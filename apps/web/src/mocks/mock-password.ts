/**
 * Sign-in (and the email change's current password) with this password answers as a wrong one;
 * any other password works. Its own module, so mocks/clients.ts and mocks/client-auth.ts share it
 * without importing each other (an import cycle left `firstClientId` uninitialised).
 */
export const MOCK_WRONG_PASSWORD = 'Wrong-password-1';
