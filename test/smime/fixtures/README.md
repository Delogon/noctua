Synthetic S/MIME test material, made with OpenSSL for these tests only.

- `test-ca.pem`: a throwaway test CA ("Noctua Test S-MIME CA"), certificate only.
- `tim-*.p12`: test-only certificates for `tim@me.example` with their private keys,
  password `test123`. They protect nothing and are not used anywhere else.
  `tim-legacy.p12` uses the old 3DES/RC2 encryption on purpose.
- `*.eml`: messages signed by or encrypted to those test certificates (`enc-rsa.eml`:
  `openssl cms -encrypt -aes256` to `tim-rsa`).
- `server-eku.pem`, `sign-only.pem`, `enc-only.pem`: self-signed test certificates
  (no private keys kept) with a web-server EKU, signing-only and encryption-only key
  usage, for the purpose checks.
