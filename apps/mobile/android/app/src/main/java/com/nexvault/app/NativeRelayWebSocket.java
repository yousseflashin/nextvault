package com.nexvault.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Lightweight, zero-dependency RFC 6455 WebSocket client for Android background service.
 * Supports ws:// and wss://, masked client frames, 7/16/64-bit payload lengths,
 * fragmented messages, and immediate Ping -> Pong replies so the relay keeps the peer online
 * even when MainActivity / WebView is suspended or swiped closed from Recents.
 */
public class NativeRelayWebSocket {
    public interface Listener {
        void onOpen();
        void onMessage(String text);
        void onClosed(int code, String reason);
        void onError(String message);
    }

    private final String urlString;
    private final Listener listener;
    private final SecureRandom random = new SecureRandom();
    private final Object writeLock = new Object();

    private volatile boolean closed = false;
    private volatile Socket socket;
    private volatile OutputStream out;
    private Thread readerThread;
    private Thread pingThread;

    public NativeRelayWebSocket(String urlString, Listener listener) {
        this.urlString = urlString;
        this.listener = listener;
    }

    public boolean isOpen() {
        return !closed && socket != null && !socket.isClosed() && socket.isConnected();
    }

    public void connect() {
        readerThread = new Thread(this::runLoop, "NextVault-NativeWS");
        readerThread.setDaemon(true);
        readerThread.start();
    }

    private void runLoop() {
        int closeCode = 1006;
        String closeReason = "Connection closed";
        try {
            URI uri = URI.create(urlString);
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "ws";
            boolean secure = "wss".equals(scheme) || "https".equals(scheme);
            String host = uri.getHost();
            if (host == null || host.isEmpty()) {
                throw new IOException("Invalid relay host in URL: " + urlString);
            }
            int port = uri.getPort();
            if (port == -1) {
                port = secure ? 443 : 80;
            }
            String path = uri.getRawPath();
            if (path == null || path.isEmpty()) path = "/";
            if (uri.getRawQuery() != null && !uri.getRawQuery().isEmpty()) {
                path = path + "?" + uri.getRawQuery();
            }

            Socket s;
            if (secure) {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                s = factory.createSocket();
                s.connect(new InetSocketAddress(host, port), 8000);
                if (s instanceof SSLSocket) {
                    ((SSLSocket) s).startHandshake();
                }
            } else {
                s = new Socket();
                s.connect(new InetSocketAddress(host, port), 8000);
            }
            s.setTcpNoDelay(true);
            s.setKeepAlive(true);
            s.setSoTimeout(45000);
            this.socket = s;

            InputStream rawIn = new BufferedInputStream(s.getInputStream(), 16384);
            this.out = s.getOutputStream();

            // Perform RFC 6455 HTTP/1.1 WebSocket Upgrade handshake
            byte[] keyBytes = new byte[16];
            random.nextBytes(keyBytes);
            String wsKey = android.util.Base64.encodeToString(keyBytes, android.util.Base64.NO_WRAP);
            String hostHeader = ((secure && port == 443) || (!secure && port == 80)) ? host : (host + ":" + port);

            String req =
                "GET " + path + " HTTP/1.1\r\n" +
                "Host: " + hostHeader + "\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Key: " + wsKey + "\r\n" +
                "Sec-WebSocket-Version: 13\r\n" +
                "User-Agent: NextVault-Android-Daemon/1.0\r\n\r\n";

            synchronized (writeLock) {
                out.write(req.getBytes(StandardCharsets.US_ASCII));
                out.flush();
            }

            String statusLine = readHttpLine(rawIn);
            if (statusLine == null || !statusLine.contains(" 101")) {
                throw new IOException("WebSocket handshake rejected: " + statusLine);
            }
            // Drain remaining HTTP response headers
            String line;
            while ((line = readHttpLine(rawIn)) != null && !line.isEmpty()) {
                // skip headers
            }

            if (closed) {
                closeSocketQuietly();
                return;
            }

            startClientPingLoop();
            if (listener != null) listener.onOpen();

            // Read WebSocket frames until closed
            ByteArrayOutputStream fragmentBuffer = new ByteArrayOutputStream();
            int fragmentOpcode = -1;

            while (!closed) {
                int b0 = rawIn.read();
                if (b0 == -1) break;
                int b1 = rawIn.read();
                if (b1 == -1) break;

                boolean fin = (b0 & 0x80) != 0;
                int opcode = b0 & 0x0F;
                boolean masked = (b1 & 0x80) != 0;
                long payloadLen = b1 & 0x7F;

                if (payloadLen == 126) {
                    int hi = readByteOrEof(rawIn);
                    int lo = readByteOrEof(rawIn);
                    payloadLen = ((hi & 0xFF) << 8) | (lo & 0xFF);
                } else if (payloadLen == 127) {
                    payloadLen = 0;
                    for (int i = 0; i < 8; i++) {
                        payloadLen = (payloadLen << 8) | (readByteOrEof(rawIn) & 0xFFL);
                    }
                }

                if (payloadLen < 0 || payloadLen > 4 * 1024 * 1024) {
                    throw new IOException("Frame too large: " + payloadLen);
                }

                byte[] maskKey = null;
                if (masked) {
                    maskKey = new byte[4];
                    readFully(rawIn, maskKey, 0, 4);
                }

                byte[] payload = new byte[(int) payloadLen];
                if (payloadLen > 0) {
                    readFully(rawIn, payload, 0, (int) payloadLen);
                    if (masked) {
                        for (int i = 0; i < payload.length; i++) {
                            payload[i] = (byte) (payload[i] ^ maskKey[i % 4]);
                        }
                    }
                }

                if (opcode == 0x8) { // CLOSE
                    closeCode = 1000;
                    closeReason = "";
                    if (payload.length >= 2) {
                        closeCode = ((payload[0] & 0xFF) << 8) | (payload[1] & 0xFF);
                        if (payload.length > 2) {
                            closeReason = new String(payload, 2, payload.length - 2, StandardCharsets.UTF_8);
                        }
                    }
                    try { sendFrame(0x8, new byte[0]); } catch (Exception ignored) {}
                    break;
                } else if (opcode == 0x9) { // PING -> respond immediately with PONG
                    sendFrame(0xA, payload);
                } else if (opcode == 0xA) { // PONG
                    // keepalive acknowledged
                } else if (opcode == 0x1 || opcode == 0x2) { // TEXT or BINARY
                    if (fin) {
                        if (opcode == 0x1 && listener != null) {
                            listener.onMessage(new String(payload, StandardCharsets.UTF_8));
                        }
                    } else {
                        fragmentOpcode = opcode;
                        fragmentBuffer.reset();
                        fragmentBuffer.write(payload);
                    }
                } else if (opcode == 0x0) { // CONTINUATION
                    if (fragmentOpcode != -1) {
                        fragmentBuffer.write(payload);
                        if (fin) {
                            if (fragmentOpcode == 0x1 && listener != null) {
                                listener.onMessage(new String(fragmentBuffer.toByteArray(), StandardCharsets.UTF_8));
                            }
                            fragmentBuffer.reset();
                            fragmentOpcode = -1;
                        }
                    }
                }
            }
        } catch (Exception err) {
            if (!closed && listener != null) {
                listener.onError(err.getMessage() != null ? err.getMessage() : err.getClass().getSimpleName());
            }
        } finally {
            closed = true;
            stopClientPingLoop();
            closeSocketQuietly();
            if (listener != null) {
                listener.onClosed(closeCode, closeReason);
            }
        }
    }

    private void startClientPingLoop() {
        pingThread = new Thread(() -> {
            while (!closed) {
                try {
                    Thread.sleep(20000);
                    if (closed || !isOpen()) break;
                    sendFrame(0x9, "nv".getBytes(StandardCharsets.US_ASCII));
                } catch (InterruptedException ie) {
                    break;
                } catch (Exception err) {
                    closeSocketQuietly();
                    break;
                }
            }
        }, "NextVault-NativeWS-Ping");
        pingThread.setDaemon(true);
        pingThread.start();
    }

    private void stopClientPingLoop() {
        Thread t = pingThread;
        pingThread = null;
        if (t != null) t.interrupt();
    }

    public boolean sendText(String text) {
        if (text == null || !isOpen()) return false;
        try {
            sendFrame(0x1, text.getBytes(StandardCharsets.UTF_8));
            return true;
        } catch (Exception err) {
            closeSocketQuietly();
            return false;
        }
    }

    private void sendFrame(int opcode, byte[] payload) throws IOException {
        OutputStream os = this.out;
        if (os == null || closed) throw new IOException("Socket not open");

        int len = payload.length;
        byte[] mask = new byte[4];
        random.nextBytes(mask);

        ByteArrayOutputStream frame = new ByteArrayOutputStream(len + 14);
        frame.write(0x80 | (opcode & 0x0F));
        if (len <= 125) {
            frame.write(0x80 | len);
        } else if (len <= 65535) {
            frame.write(0x80 | 126);
            frame.write((len >> 8) & 0xFF);
            frame.write(len & 0xFF);
        } else {
            frame.write(0x80 | 127);
            long l = len;
            for (int i = 7; i >= 0; i--) {
                frame.write((int) ((l >> (8 * i)) & 0xFF));
            }
        }
        frame.write(mask);
        for (int i = 0; i < len; i++) {
            frame.write(payload[i] ^ mask[i % 4]);
        }

        synchronized (writeLock) {
            os.write(frame.toByteArray());
            os.flush();
        }
    }

    public void close() {
        closed = true;
        stopClientPingLoop();
        try {
            if (out != null) {
                byte[] closePayload = new byte[] { (byte) (1000 >> 8), (byte) (1000 & 0xFF) };
                sendFrame(0x8, closePayload);
            }
        } catch (Exception ignored) {}
        closeSocketQuietly();
    }

    private void closeSocketQuietly() {
        Socket s = this.socket;
        this.socket = null;
        this.out = null;
        if (s != null) {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    private static int readByteOrEof(InputStream in) throws IOException {
        int b = in.read();
        if (b == -1) throw new EOFException("Unexpected EOF in WebSocket frame");
        return b;
    }

    private static void readFully(InputStream in, byte[] buf, int off, int len) throws IOException {
        int total = 0;
        while (total < len) {
            int n = in.read(buf, off + total, len - total);
            if (n == -1) throw new EOFException("Unexpected EOF while reading frame payload");
            total += n;
        }
    }

    private static String readHttpLine(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int prev = -1;
        int cur;
        while ((cur = in.read()) != -1) {
            if (prev == '\r' && cur == '\n') {
                byte[] bytes = baos.toByteArray();
                int end = bytes.length > 0 && bytes[bytes.length - 1] == '\r' ? bytes.length - 1 : bytes.length;
                return new String(bytes, 0, end, StandardCharsets.US_ASCII);
            }
            baos.write(cur);
            prev = cur;
        }
        if (baos.size() == 0) return null;
        return new String(baos.toByteArray(), StandardCharsets.US_ASCII);
    }
}
