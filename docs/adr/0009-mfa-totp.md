# Add TOTP multi-factor authentication to password sign-in

Users can opt in to a second factor for password sign-in. Enrollment is
self-service from Settings → Account: the server returns a one-time TOTP secret
and `otpauth://` URI (rendered as a QR code in the client), and MFA becomes
active only after the first valid 6-digit code. The secret is encrypted with the
same versioned AES-256-GCM cipher used for provider credentials.

Password sign-in checks the password first; for an MFA-enabled account it
returns a short-lived challenge token instead of setting a session cookie. The
second step accepts the current TOTP code or a one-time recovery code. Recovery
codes are shown once at enrollment and stored only as SHA-256 hashes. Challenge
tokens live in `auth_sessions` with purpose `mfa_challenge` and cannot be used
as browser sessions.

Disabling MFA requires the current password and a valid TOTP or recovery code,
keeps the current browser session, and revokes other browser sessions. A System
Administrator can reset another user's MFA from the operations page; that clears
the secret and recovery codes and revokes every session for the target user.
Password sign-in stays the only entry point subject to MFA; Google sign-in keeps
its existing flow.
