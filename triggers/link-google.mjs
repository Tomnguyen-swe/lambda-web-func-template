import { measure } from "../shared/metrics.mjs";
import { CognitoIdentityProvider } from "@aws-sdk/client-cognito-identity-provider";

// Reuse the runtime-provided SDK client across warm invocations.
const client = new CognitoIdentityProvider({ maxAttempts: 2 });

export const handler = event => measure("PreSignup", () => preSignup(event, client));

export const preSignup = (event, client) => {
  if (event.triggerSource !== "PreSignUp_ExternalProvider") return Promise.resolve(event);
  const match = /^Google_([^_]+)$/i.exec(event.userName);
  const attributes = event.request.userAttributes;
  const email = (attributes.email || "").toLowerCase();
  if (!match || !email || attributes.email_verified !== "true") {
    return Promise.reject(new Error("A verified Google email is required."));
  }

  // Only a missing lookup result permits creating a new Google profile.
  return measure("CognitoLookup", async () => {
    try {
      return await client.adminGetUser({ UserPoolId: event.userPoolId, Username: email });
    } catch (error) {
      if (error.name === "UserNotFoundException") return null;
      throw error;
    }
  }).then(user => user === null ? event : linkExisting(event, client, user, email, match[1]));
};

function linkExisting(event, client, user, email, subject) {
  const local = Object.create(null);
  for (const { Name, Value } of user.UserAttributes) local[Name] = Value;
  // Google may have verified a third-party mailbox before it changed owners.
  if (!email.endsWith("@gmail.com") || !user.Enabled || user.UserStatus !== "CONFIRMED" ||
      local.email_verified !== "true" || (local.email || "").toLowerCase() !== email) {
    throw new Error("Sign in with your existing account.");
  }
  const google = JSON.parse(local.identities == null ? "[]" : local.identities).filter(i => i.providerName === "Google");
  if (google.some(i => i.userId !== subject)) throw new Error("Google identity conflict.");
  if (!google.length) {
    return measure("CognitoLink", () => client.adminLinkProviderForUser({
      UserPoolId: event.userPoolId,
      DestinationUser: { ProviderName: "Cognito", ProviderAttributeValue: user.Username },
      SourceUser: {
        ProviderName: "Google", ProviderAttributeName: "Cognito_Subject",
        ProviderAttributeValue: subject,
      }
    })).then(() => event);
  }
  return event;
}
