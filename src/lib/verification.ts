import { CognitoJwtVerifier } from "aws-jwt-verify";
import { FetchError, JwksValidationError, JwtBaseError } from "aws-jwt-verify/error";

const { COGNITO_ISSUER: issuer, COGNITO_CLIENT_ID: clientId } = process.env;
// Derive the trusted pool ID from the configured issuer before accepting any tokens.
const userPoolId = issuer?.split("/").pop();
if (!clientId || !userPoolId || CognitoJwtVerifier.parseUserPoolId(userPoolId, issuer).issuer !== issuer) {
  throw new Error("Configure a valid COGNITO_ISSUER and COGNITO_CLIENT_ID before starting");
}

// Reuse the verifier and its signing-key cache across Lambda requests.
const verifier = CognitoJwtVerifier.create({
  userPoolId,
  clientId,
  tokenUse: "access",
  // OAuth and direct Cognito sign-in issue different access-token scopes.
  scope: ["openid", "aws.cognito.signin.user.admin"],
});

// Verify the token returned by Cognito at login or read from the session cookie.
// Missing or invalid tokens return undefined. Signing-key outages propagate as errors.
export async function verifyAccessToken(token: unknown) {
  if (typeof token !== "string" || !token) return;

  try {
    // Check the JWT signature, expiry, pool, client, access-token type and allowed scope.
    const claims = await verifier.verify(token);
    // Require the exact configured issuer, a user ID (sub) and an expiration time (exp).
    if (claims.iss !== issuer || !claims.sub || typeof claims.exp !== "number") return;
    // Convert JWT expiration from seconds to milliseconds for the cookie expiry date.
    const direct = claims.scope?.split(" ").includes("aws.cognito.signin.user.admin");
    return { id: claims.sub, direct, expires: new Date(claims.exp * 1000) };
  } catch (error) {
    // Keep signing-key outages distinct from invalid credentials.
    if (error instanceof FetchError || error instanceof JwksValidationError) throw error;
    if (!(error instanceof JwtBaseError)) throw error;
  }
}
