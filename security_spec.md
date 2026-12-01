# Security Specification for Doctor Tools

## 1. Data Invariants
- Shared store data lives under `/users/main_store/*` (`ownerId == 'main_store'`) and is strictly accessible only to verified store admins (`fox.tech7777@gmail.com`, `aa7ahmed.2007@gmail.com`, `doctortools21@gmail.com`, `amarreda821@gmail.com`) or verified store members present in `/users/main_store/members/{uid}`.
- Any verified Google user can join `/users/main_store/members/{uid}` with `role == 'member'` ONLY by supplying the valid System Access Code verified server-side against `/users/main_store/config/access` (bootstrap default `'22276'` before custom configuration). Self-assigning `role == 'admin'` is strictly blocked.
- Only verified store admins can read/update `/users/main_store/config/access`, list all members, or revoke any member (revocation causes instant, synchronous loss of all store access).
- All write operations require a signed-in user with a verified email (`request.auth != null && request.auth.token.email_verified == true`).
- Read operations on PII and business records (`customers`, `suppliers`, `invoices`, `purchases`, `profile`) are strictly restricted to the owner (`request.auth.uid == userId`), verified store admins, or authorized store members of `main_store`.
- List queries require `resource.data.ownerId == userId` so Firestore enforces query-level ownership filtering (`where('ownerId', '==', workspaceId)`).
- Every entity enforces strict `hasAll([...]) && hasOnly([...])` key allowlists, explicit optional field presence checks, bounded string lengths, bounded list sizes (`<= 500`), and immutable `ownerId` and `createdAt` fields.
- Document IDs in single-document operations (`get`, `create`, `update`, `delete`) must satisfy `isValidId(id)` (`<= 128` chars matching `^[a-zA-Z0-9_\-]+$`).

## 2. The "Dirty Dozen" Payloads
All 12 payloads below must return `PERMISSION_DENIED`:

1. **Unauthenticated Read/List on Inventory**
   - `auth: null`, `LIST /users/user123/inventory`
2. **Shadow Field Injection on Customer (`isAdmin: true`)**
   ```json
   {
     "ownerId": "user123",
     "serialNumber": "CUST-1001",
     "name": "Ali Hassan",
     "phone": "0123456789",
     "balance": 150,
     "createdAt": 1781234567000,
     "updatedAt": 1781234567000,
     "isAdmin": true
   }
   ```
3. **Identity Spoofing (Setting `ownerId` to another user)**
   ```json
   {
     "ownerId": "victim_uid",
     "name": "Doctor Tools",
     "phone": "0112223334",
     "address": "Cairo, Egypt",
     "createdAt": 1781234567000,
     "updatedAt": 1781234567000
   }
   ```
4. **Cross-User PII Read**
   - Authenticated as `attacker_uid`, `GET /users/victim_uid/customers/cust1`
5. **Unverified Email Admin Spoof**
   - Authenticated with `email: "fox.tech7777@gmail.com"`, `email_verified: false`, `GET /users/victim_uid/customers/cust1`
6. **Value Poisoning on Inventory (`quantity` string, `purchasePrice` boolean)**
   ```json
   {
     "ownerId": "user123",
     "code": "PART-999",
     "name": "Malicious Part",
     "brand": "Toyota",
     "compatibleCars": "All",
     "category": "فلاتر",
     "storageLocation": "Rack A",
     "quantity": "NOT_A_NUMBER",
     "purchasePrice": true,
     "sellPrice": 250,
     "createdAt": 1781234567000,
     "updatedAt": 1781234567000
   }
   ```
7. **Resource Poisoning (Oversized/Invalid Document ID)**
   - `CREATE /users/user123/inventory/<200-char-invalid-id!@#>`
8. **Empty Schema Bypass on Category Creation**
   ```json
   {}
   ```
9. **Immutable `ownerId` Modification on Inventory Update**
   ```json
   {
     "ownerId": "attacker_uid",
     "updatedAt": 1781234567999
   }
   ```
10. **Immutable `createdAt` Modification on Supplier Update**
    ```json
    {
      "createdAt": 10000000,
      "updatedAt": 1781234567999
    }
    ```
11. **Oversized Notification Message (> 500 characters)**
    ```json
    {
      "ownerId": "user123",
      "message": "<501+ characters>",
      "date": "2026-06-17T12:00:00Z",
      "read": false,
      "createdAt": 1781234567000,
      "updatedAt": 1781234567000
    }
    ```
12. **Non-Array `items` Payload on Invoice**
    ```json
    {
      "ownerId": "user123",
      "invoiceNumber": "INV-1001",
      "date": "2026-06-17T12:00:00Z",
      "customerId": "CUST-1",
      "items": "NOT_AN_ARRAY",
      "total": 100,
      "paid": 100,
      "createdAt": 1781234567000,
      "updatedAt": 1781234567000
    }
    ```
