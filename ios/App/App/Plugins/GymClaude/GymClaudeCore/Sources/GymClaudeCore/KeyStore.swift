import Foundation
import Security

/// The key's shape check before saving (docs/ios-setup.md "Slice 3 API notes"). Anthropic's docs
/// show keys only as `sk-ant-…`; the length bounds are our own sanity check.
public enum KeyShape {
    public static let prefix = "sk-ant-"
    public static let minLength = 20
    public static let maxLength = 300

    /// Leading / trailing whitespace (a pasted newline) is dropped; anything inside must be
    /// printable ASCII with no spaces. Nil when the result isn't key-shaped.
    public static func normalized(_ raw: String) -> String? {
        let key = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard key.hasPrefix(prefix), (minLength...maxLength).contains(key.utf8.count) else {
            return nil
        }
        guard key.unicodeScalars.allSatisfy({ (0x21...0x7E).contains($0.value) }) else {
            return nil
        }
        return key
    }
}

/// Where the key lives. JS can save, replace, remove and ask whether one exists; only the
/// service reads it, to put it in the `x-api-key` header.
public protocol KeyStore: Sendable {
    func save(_ key: String) throws
    func read() throws -> String?
    /// When the saved key was written; nil when there is none.
    func savedAt() throws -> Date?
    func delete() throws
}

public struct KeychainError: Error, Sendable {
    public let status: OSStatus
}

/// The Keychain item's attributes: readable only on this iPhone while it is unlocked, never in
/// backups, never in iCloud Keychain.
public enum KeychainItem {
    public static let service = "com.wongsaton.gymclean.claude"
    public static let account = "anthropic-api-key"

    /// Identifies the item (used for read, delete and attribute queries).
    public static func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
        ]
    }

    /// Everything `SecItemAdd` gets.
    public static func addAttributes(keyData: Data) -> [String: Any] {
        var q = baseQuery()
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        q[kSecValueData as String] = keyData
        return q
    }
}

/// The real store (iPhone Keychain).
public struct KeychainKeyStore: KeyStore {
    public init() {}

    public func save(_ key: String) throws {
        // Replace = delete + add, so the attributes are always the ones above.
        try delete()
        let status = SecItemAdd(KeychainItem.addAttributes(keyData: Data(key.utf8)) as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    public func read() throws -> String? {
        var q = KeychainItem.baseQuery()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = out as? Data else {
            throw KeychainError(status: status)
        }
        return String(data: data, encoding: .utf8)
    }

    public func savedAt() throws -> Date? {
        var q = KeychainItem.baseQuery()
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let attrs = out as? [String: Any] else {
            throw KeychainError(status: status)
        }
        return (attrs[kSecAttrModificationDate as String] as? Date)
            ?? (attrs[kSecAttrCreationDate as String] as? Date)
            ?? Date(timeIntervalSince1970: 0)
    }

    public func delete() throws {
        let status = SecItemDelete(KeychainItem.baseQuery() as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainError(status: status)
        }
    }
}
