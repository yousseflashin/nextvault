/**
 * apps/desktop/src/services/desktopVaultService.js
 *
 * Desktop Vault Business Logic & Domain Service
 *
 * Encapsulates vault business rules, credential CRUD, bulk operations,
 * and peer-to-peer sync reconciliation using the shared @nexvault/core engines.
 * Keeps main.js purely focused on Electron application lifecycle and IPC routing.
 */

'use strict';

const {
  SyncEngine,
  ConflictResolver,
  normalizeDomain,
  mergeCredentials
} = require('@nexvault/core');

class DesktopVaultService {
  /**
   * @param {Object} options
   * @param {Object} options.database NexVaultDatabase instance
   * @param {Object} options.security NexVaultSecurity instance
   */
  constructor({ database, security }) {
    this.database = database;
    this.security = security;
  }

  /**
   * Returns the current authenticated user context, or null if locked.
   */
  getUserContext() {
    return this.security.getUserContext();
  }

  /**
   * Checks if the master password is valid and unlocks user context.
   */
  authenticateUser(username, password) {
    const user = this.database.getUser(username);
    if (!user) {
      throw new Error('User not found');
    }
    const isValid = this.security.verifyPassword(password, user.password_hash);
    if (!isValid) {
      throw new Error('Invalid master password');
    }
    const encryptionKey = this.security.deriveMasterKey(password, user.username);
    this.security.setUserContext({
      username: user.username,
      encryptionKey,
      userId: user.id
    });
    return {
      success: true,
      user: {
        id: user.id,
        username: user.username,
        tokenPublicKey: user.token_public_key,
        tokenSignature: user.token_signature
      }
    };
  }

  /**
   * Locks the vault by clearing security session.
   */
  lockVault() {
    this.security.clearUserContext();
    return { success: true };
  }

  /**
   * Lists decrypted passwords for the active user.
   */
  listPasswords() {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');
    return this.database.listPasswords(user.id, context.encryptionKey);
  }

  /**
   * Adds or updates a password with Lamport clock increment.
   */
  addPassword(serviceName, password, username = '') {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');

    const cleanUser = String(username || '').trim();
    const existing = this.database.getPassword(user.id, serviceName, cleanUser);
    const logicalCounter = (Number(existing?.logical_counter) || 0) + 1;
    const updatedAt = Date.now();
    const deviceId = this.security.getDeviceId ? this.security.getDeviceId() : 'desktop-node';

    return this.database.addPassword(
      user.id,
      serviceName,
      password,
      context.encryptionKey,
      cleanUser,
      updatedAt,
      logicalCounter,
      deviceId,
      existing?.otp_secret || ''
    );
  }

  /**
   * Deletes a password and creates an incremental tombstone.
   */
  deletePassword(serviceName, username = '') {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');

    const cleanUser = String(username || '').trim();
    const existing = this.database.getPassword(user.id, serviceName, cleanUser);
    const logicalCounter = (Number(existing?.logical_counter) || 0) + 1;
    const deletedAt = Date.now();
    const deviceId = this.security.getDeviceId ? this.security.getDeviceId() : 'desktop-node';

    return this.database.deletePassword(
      user.id,
      serviceName,
      cleanUser,
      deletedAt,
      logicalCounter,
      deviceId
    );
  }

  /**
   * Lists OTP records for the active user.
   */
  listOTPs() {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');
    return this.database.listOTPs(user.id, context.encryptionKey);
  }

  /**
   * Adds or updates an OTP secret.
   */
  addOTP(serviceName, secret) {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');

    const existing = this.database.getOtpSecretByService(user.id, serviceName);
    const logicalCounter = (Number(existing?.logical_counter) || 0) + 1;
    const updatedAt = Date.now();

    return this.database.addOTP(
      user.id,
      serviceName,
      secret,
      context.encryptionKey,
      updatedAt,
      logicalCounter
    );
  }

  /**
   * Deletes all passwords and generates tombstones.
   */
  deleteAllPasswords() {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');
    const now = Date.now();
    return this.database.deleteAllPasswords(user.id, now);
  }

  /**
   * Deletes all OTP secrets and generates tombstones.
   */
  deleteAllOTPs() {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');
    const now = Date.now();
    return this.database.deleteAllOTPs(user.id, now);
  }

  /**
   * Deletes all vault entries (both passwords and OTPs).
   */
  deleteAllVault() {
    const pwdRes = this.deleteAllPasswords();
    const otpRes = this.deleteAllOTPs();
    return {
      passwordsCount: pwdRes.count || 0,
      otpsCount: otpRes.count || 0,
      deletedServices: [...(pwdRes.deletedServices || []), ...(otpRes.deletedServices || [])]
    };
  }

  /**
   * Retrieves a single password by service name and optional username.
   */
  getPassword(serviceName, username = '') {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');
    const cleanUser = String(username || '').trim();
    const p = this.database.getPassword(user.id, serviceName, cleanUser);
    if (!p) return null;
    const credential = this.database.decryptData(p.encrypted_data, context.encryptionKey, p.iv);
    return {
      service: p.service_name,
      username: p.username || '',
      password: credential,
      otpSecret: p.otp_secret || '',
      updatedAt: p.updated_at,
      logicalCounter: p.logical_counter,
      peerId: p.peer_id
    };
  }

  /**
   * Deletes an OTP secret and creates a tombstone.
   */
  deleteOTP(serviceName) {
    const context = this.getUserContext();
    if (!context) throw new Error('Vault is locked');
    const user = this.database.getUser(context.username);
    if (!user) throw new Error('User not found');

    const deletedAt = Date.now();
    return this.database.deleteOtpSecret(user.id, serviceName, deletedAt);
  }

  /**
   * Reconciles incoming peer vault data using the shared cross-platform SyncEngine.
   *
   * @param {Object} vaultData Inbound vault payload from peer
   * @param {string} fromPeerId Peer device ID
   * @returns {{ stateChanged: boolean, stats: Object }}
   */
  reconcilePeerVaultSync(vaultData, fromPeerId) {
    const context = this.getUserContext();
    if (!context || !vaultData) return { stateChanged: false, stats: {} };
    const user = this.database.getUser(context.username);
    if (!user) return { stateChanged: false, stats: {} };

    // 1. Gather current local state from database with decrypted credentials
    const rawPasswords = this.database.getPasswords(user.id) || [];
    const currentPasswords = [];
    for (const p of rawPasswords) {
      try {
        const credential = this.database.decryptData(p.encrypted_data, context.encryptionKey, p.iv);
        currentPasswords.push({
          id: p.id,
          service: p.service_name,
          service_name: p.service_name,
          username: p.username || '',
          credential,
          otpSecret: p.otp_secret || '',
          updatedAt: Number(p.updated_at) || 0,
          logicalCounter: Number(p.logical_counter) || 0,
          peerId: p.peer_id || ''
        });
      } catch {}
    }

    const rawOtps = this.database.getOtpSecrets(user.id) || [];
    const currentOtps = [];
    for (const o of rawOtps) {
      try {
        const secret = o.encrypted_data ? this.database.decryptData(o.encrypted_data, context.encryptionKey, o.iv) : o.secret;
        currentOtps.push({
          service: o.service_name,
          service_name: o.service_name,
          secret,
          updatedAt: Number(o.updated_at) || 0,
          logicalCounter: Number(o.logical_counter) || 0,
          peerId: o.peer_id || '',
          account: o.account || '',
          digits: o.digits || 6,
          period: o.period || 30,
          algorithm: o.algorithm || 'SHA1'
        });
      } catch {}
    }

    const currentDeleted = this.database.getDeletedRecords(user.id) || [];

    const localState = {
      passwords: currentPasswords,
      otps: currentOtps,
      deletedRecords: currentDeleted.map(d => ({
        service: d.service_name || d.service,
        type: d.item_type || d.type,
        deletedAt: Number(d.deleted_at || d.deletedAt) || 0,
        logicalCounter: Number(d.logical_counter || d.logicalCounter) || 0,
        peerId: d.peer_id || d.peerId || ''
      }))
    };

    // 2. Deterministic conflict resolution & delta reconciliation via SyncEngine
    const result = SyncEngine.reconcileVaultData(localState, vaultData, fromPeerId);

    if (!result.stateChanged) {
      return { stateChanged: false, stats: result.stats };
    }

    // 3. Persist reconciled changes into SQLite
    // A. Reconcile tombstones
    for (const d of result.deletedRecords) {
      this.database.recordTombstone(
        user.id,
        d.service,
        d.type,
        d.deletedAt,
        d.logicalCounter,
        d.peerId
      );
    }

    // B. Reconcile passwords (distinct accounts for same service are preserved)
    for (const p of result.passwords) {
      this.database.addPassword(
        user.id,
        p.service,
        p.credential,
        context.encryptionKey,
        p.username || '',
        p.updatedAt,
        p.logicalCounter,
        p.peerId,
        p.otpSecret || ''
      );
    }

    // C. Remove passwords deleted by tombstones (match service AND username) without inflating tombstone clocks
    for (const oldP of currentPasswords) {
      const match = result.passwords.some(p => {
        return normalizeDomain(p.service) === normalizeDomain(oldP.service_name) &&
               String(p.username || '').toLowerCase() === String(oldP.username || '').toLowerCase();
      });
      if (!match) {
        if (typeof this.database.removePasswordRow === 'function') {
          this.database.removePasswordRow(user.id, oldP.service_name, oldP.username);
        } else {
          this.database.deletePassword(user.id, oldP.service_name, oldP.username, Date.now(), 0, fromPeerId);
        }
      }
    }

    // D. Reconcile OTPs (preserving logical clocks and peer attribution)
    for (const o of result.otps) {
      this.database.addOTP(
        user.id,
        o.service,
        o.secret,
        context.encryptionKey,
        o.updatedAt,
        o.logicalCounter || 1,
        o.peerId || fromPeerId || ''
      );
    }

    // E. Remove OTPs deleted by tombstones without inflating tombstone clocks
    for (const oldO of currentOtps) {
      const match = result.otps.some(o => {
        return normalizeDomain(o.service) === normalizeDomain(oldO.service_name);
      });
      if (!match) {
        if (typeof this.database.removeOtpRow === 'function') {
          this.database.removeOtpRow(user.id, oldO.service_name);
        } else {
          this.database.deleteOtpSecret(user.id, oldO.service_name, Date.now());
        }
      }
    }

    return { stateChanged: true, stats: result.stats };
  }

  /**
   * Prepares the full vault payload for peer synchronization.
   */
  getSyncPayload() {
    const context = this.getUserContext();
    if (!context) return null;
    const user = this.database.getUser(context.username);
    if (!user) return null;

    const rawPasswords = this.database.getPasswords(user.id) || [];
    const decryptedPasswords = [];
    for (const p of rawPasswords) {
      try {
        const credential = this.database.decryptData(p.encrypted_data, context.encryptionKey, p.iv);
        decryptedPasswords.push({
          service: p.service_name,
          username: p.username || '',
          credential,
          otpSecret: p.otp_secret || '',
          createdAt: p.created_at,
          updatedAt: Number(p.updated_at) || 0,
          logicalCounter: Number(p.logical_counter) || 0,
          peerId: p.peer_id || ''
        });
      } catch (err) {
        console.warn('[DesktopVaultService] Failed to decrypt password for sync payload:', p.service_name, err.message);
      }
    }

    const rawOtps = this.database.getOtpSecrets(user.id) || [];
    const decryptedOtps = [];
    for (const o of rawOtps) {
      try {
        const secret = o.encrypted_data ? this.database.decryptData(o.encrypted_data, context.encryptionKey, o.iv) : o.secret;
        decryptedOtps.push({
          service: o.service_name,
          secret,
          updatedAt: Number(o.updated_at) || 0,
          logicalCounter: Number(o.logical_counter) || 0,
          peerId: o.peer_id || '',
          otp_type: o.otp_type || 'TOTP'
        });
      } catch (err) {
        console.warn('[DesktopVaultService] Failed to decrypt OTP for sync payload:', o.service_name, err.message);
      }
    }

    const deleted = this.database.getDeletedRecords(user.id) || [];

    return SyncEngine.prepareSyncPayload({
      passwords: decryptedPasswords,
      otps: decryptedOtps,
      deletedRecords: deleted.map(d => ({
        service: d.service_name || d.service,
        type: d.item_type || d.type,
        deletedAt: Number(d.deleted_at || d.deletedAt) || 0,
        logicalCounter: Number(d.logical_counter || d.logicalCounter) || 0,
        peerId: d.peer_id || d.peerId || ''
      }))
    });
  }
}

module.exports = DesktopVaultService;
