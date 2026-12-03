package com.studyquiz.ai;

import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.CancellationSignal;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Native Android Google Sign-In Plugin using Jetpack Credential Manager.
 * Opens Android's native Gmail account picker sheet directly inside StudyQuiz AI
 * (zero Chrome redirects, zero external web pages) and returns the Google ID token
 * straight to Firebase Auth signInWithCredential().
 */
@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {
    private volatile CancellationSignal activeCancellationSignal = null;

    private static String computeSigningSha1(Context ctx) {
        try {
            PackageManager pm = ctx.getPackageManager();
            String pkg = ctx.getPackageName();
            Signature[] signatures = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                if (info.signingInfo != null) {
                    signatures = info.signingInfo.hasMultipleSigners()
                        ? info.signingInfo.getApkContentsSigners()
                        : info.signingInfo.getSigningCertificateHistory();
                }
            } else {
                @SuppressWarnings("deprecation")
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                @SuppressWarnings("deprecation")
                Signature[] legacySigs = info.signatures;
                signatures = legacySigs;
            }
            if (signatures == null || signatures.length == 0) return "";
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] digest = md.digest(signatures[0].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < digest.length; i++) {
                if (i > 0) sb.append(':');
                sb.append(String.format(Locale.US, "%02X", digest[i] & 0xFF));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static boolean isLikelyConfigOrSha1Error(String rawMsg) {
        if (rawMsg == null) return false;
        String lower = rawMsg.toLowerCase(Locale.US);
        return lower.contains("developer console")
            || lower.contains("not set up")
            || lower.contains("reauth failed")
            || lower.contains("28436")
            || lower.contains("status code: 10")
            || lower.contains("status code: 16")
            || lower.contains("[10]")
            || lower.contains("[16]")
            || lower.contains("sha-1")
            || lower.contains("sha1")
            || lower.contains("cannot find a matching credential")
            || lower.contains("caller has been temporarily blocked");
    }

    @PluginMethod
    public void getSigningSha1(PluginCall call) {
        JSObject res = new JSObject();
        res.put("sha1", computeSigningSha1(getContext()));
        res.put("packageName", getContext().getPackageName());
        call.resolve(res);
    }

    @PluginMethod
    public void cancelSignIn(PluginCall call) {
        CancellationSignal sig = activeCancellationSignal;
        activeCancellationSignal = null;
        if (sig != null) {
            try {
                sig.cancel();
            } catch (Exception ignored) {
                // ignore
            }
        }
        call.resolve(new JSObject().put("cancelled", true));
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        final String serverClientId = call.getString("serverClientId", "").trim();
        if (serverClientId.isEmpty()) {
            call.reject("Missing Google Web Client ID (serverClientId).");
            return;
        }

        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Android Activity is not active. Please try again.");
            return;
        }

        activity.runOnUiThread(() -> startNativeGoogleSignIn(activity, serverClientId, call, false));
    }

    private void startNativeGoogleSignIn(
        Activity activity,
        String serverClientId,
        PluginCall call,
        boolean useLegacyFallbackOption
    ) {
        try {
            CredentialManager credentialManager = CredentialManager.create(activity);
            GetCredentialRequest.Builder reqBuilder = new GetCredentialRequest.Builder();

            if (!useLegacyFallbackOption) {
                GetSignInWithGoogleOption signInOption =
                    new GetSignInWithGoogleOption.Builder(serverClientId).build();
                reqBuilder.addCredentialOption(signInOption);
            } else {
                GetGoogleIdOption googleIdOption = new GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(serverClientId)
                    .setAutoSelectEnabled(false)
                    .build();
                reqBuilder.addCredentialOption(googleIdOption);
            }

            CancellationSignal signal = new CancellationSignal();
            activeCancellationSignal = signal;

            credentialManager.getCredentialAsync(
                activity,
                reqBuilder.build(),
                signal,
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(@NonNull GetCredentialResponse response) {
                        activeCancellationSignal = null;
                        Credential credential = response.getCredential();
                        if (
                            credential instanceof CustomCredential &&
                            GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(
                                credential.getType()
                            )
                        ) {
                            try {
                                GoogleIdTokenCredential googleCred =
                                    GoogleIdTokenCredential.createFrom(credential.getData());
                                String idToken = googleCred.getIdToken();
                                if (idToken == null || idToken.trim().isEmpty()) {
                                    call.reject("Google Sign-In returned an empty ID token. Please try again.");
                                    return;
                                }
                                JSObject out = new JSObject();
                                out.put("idToken", idToken);
                                out.put("email", googleCred.getId() != null ? googleCred.getId() : "");
                                out.put(
                                    "displayName",
                                    googleCred.getDisplayName() != null ? googleCred.getDisplayName() : ""
                                );
                                out.put(
                                    "photoUrl",
                                    googleCred.getProfilePictureUri() != null
                                        ? googleCred.getProfilePictureUri().toString()
                                        : ""
                                );
                                call.resolve(out);
                            } catch (Exception parseEx) {
                                String detail = parseEx.getMessage() != null && !parseEx.getMessage().trim().isEmpty()
                                    ? parseEx.getMessage()
                                    : parseEx.getClass().getSimpleName();
                                if (parseEx instanceof GoogleIdTokenParsingException) {
                                    call.reject("Invalid Google ID token response: " + detail);
                                } else {
                                    call.reject("Failed to parse Google ID token credential: " + detail);
                                }
                            }
                        } else {
                            call.reject("Unsupported credential type returned by Google Sign-In.");
                        }
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        activeCancellationSignal = null;

                        if (e instanceof GetCredentialCancellationException) {
                            call.reject("USER_CANCELLED", "USER_CANCELLED");
                            return;
                        }

                        // If primary Sign-In with Google sheet returned NoCredentialException once,
                        // retry once with GetGoogleIdOption (handles older Play Services devices cleanly).
                        if (!useLegacyFallbackOption && e instanceof NoCredentialException) {
                            startNativeGoogleSignIn(activity, serverClientId, call, true);
                            return;
                        }

                        String rawMessage = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                        if (isLikelyConfigOrSha1Error(rawMessage) || e instanceof NoCredentialException) {
                            String sha1 = computeSigningSha1(activity);
                            call.reject(
                                "SHA1_CONFIG_REQUIRED|" + sha1 + "|" + rawMessage,
                                "SHA1_CONFIG_REQUIRED"
                            );
                            return;
                        }

                        call.reject(rawMessage);
                    }
                }
            );
        } catch (Exception ex) {
            activeCancellationSignal = null;
            call.reject(ex.getMessage() != null ? ex.getMessage() : "Could not open native Google Sign-In.");
        }
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        try {
            Context ctx = getContext();
            CredentialManager credentialManager = CredentialManager.create(ctx);
            ClearCredentialStateRequest clearReq = new ClearCredentialStateRequest();
            credentialManager.clearCredentialStateAsync(
                clearReq,
                new CancellationSignal(),
                ContextCompat.getMainExecutor(ctx),
                new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override
                    public void onResult(Void result) {
                        call.resolve(new JSObject().put("signedOut", true));
                    }

                    @Override
                    public void onError(@NonNull ClearCredentialException e) {
                        // Non-fatal: still resolve so Firebase sign-out proceeds cleanly
                        call.resolve(new JSObject().put("signedOut", true));
                    }
                }
            );
        } catch (Exception e) {
            call.resolve(new JSObject().put("signedOut", true));
        }
    }
}
