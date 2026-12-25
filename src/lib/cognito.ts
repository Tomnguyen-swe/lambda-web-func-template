import { attempt } from "../../shared/https.ts";

// Public user-pool operations take a client ID or a user access token.
// The issuer is configured by Terraform. Never accept an endpoint from the form.
const endpoint = new URL(process.env.COGNITO_ISSUER!);
if (endpoint.protocol !== "https:") throw new Error("Cognito requires HTTPS");

type Operation = "InitiateAuth" | "SignUp" | "ConfirmSignUp" | "ResendConfirmationCode" |
  "ForgotPassword" | "ConfirmForgotPassword" | "GetUser";
type Result = {
  AuthenticationResult?: { AccessToken?: string };
  UserConfirmed?: boolean;
  ChallengeName?: string;
  UserAttributes?: { Name: string; Value: string }[];
};

export function cognito(operation: Operation, input: Record<string, unknown>) {
  return attempt(async (): Promise<Result> => {
    const response = await fetch(endpoint.origin + "/", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        "Content-Type": "application/x-amz-json-1.1",
        "X-Amz-Target": "AWSCognitoIdentityProviderService." + operation,
      },
      body: JSON.stringify(operation === "GetUser" ? input : {
        ClientId: process.env.COGNITO_CLIENT_ID, ...input,
      }),
    });
    const text = await response.text();
    const body = text ? JSON.parse(text) : {};
    if (!response.ok) {
      // Discard upstream descriptions, which may contain private attributes.
      const error = new Error("Cognito request failed");
      const type = response.headers.get("x-amzn-errortype") ?? body?.__type;
      if (typeof type === "string") error.name = type.split("#").pop()!.split(":")[0];
      throw error;
    }
    return body;
  });
}
