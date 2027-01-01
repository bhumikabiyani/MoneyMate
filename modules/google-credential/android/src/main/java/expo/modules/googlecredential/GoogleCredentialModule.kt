package expo.modules.googlecredential

import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialInterruptedException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Sign in with Google through Android Credential Manager (issue #8).
 *
 * signIn(webClientId) shows Google's "Sign in with Google" account chooser
 * (GetSignInWithGoogleOption: always lets the user pick or add an account, so it
 * suits explicit sign-in and switching accounts) with a fresh nonce per attempt,
 * and resolves { idToken, rawNonce } for supabase.auth.signInWithIdToken.
 *
 * Failures reject with a code only (CANCELLED, IN_PROGRESS, NO_CREDENTIAL,
 * UNSUPPORTED, INTERRUPTED, INVALID_RESPONSE, NO_ACTIVITY, NOT_CONFIGURED,
 * FAILED): platform messages can contain account details and are never forwarded.
 * Nothing here logs; the token and nonce are returned, never stored.
 */
class GoogleCredentialModule : Module() {
  private val inFlight = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("GoogleCredential")

    AsyncFunction("signIn") Coroutine { webClientId: String ->
      if (webClientId.isBlank()) throw CredentialError("NOT_CONFIGURED")
      val activity = appContext.currentActivity ?: throw CredentialError("NO_ACTIVITY")
      if (!inFlight.compareAndSet(false, true)) throw CredentialError("IN_PROGRESS")
      try {
        val nonce = NonceFactory.create()
        val option = GetSignInWithGoogleOption.Builder(webClientId)
          .setNonce(nonce.hashed)
          .build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val credential = CredentialManager.create(activity).getCredential(activity, request).credential
        if (credential !is CustomCredential || credential.type !in GOOGLE_ID_TOKEN_TYPES) {
          throw CredentialError("INVALID_RESPONSE")
        }
        val google = GoogleIdTokenCredential.createFrom(credential.data)
        mapOf("idToken" to google.idToken, "rawNonce" to nonce.raw)
      } catch (e: CredentialError) {
        throw e
      } catch (e: GetCredentialCancellationException) {
        throw CredentialError("CANCELLED")
      } catch (e: NoCredentialException) {
        throw CredentialError("NO_CREDENTIAL")
      } catch (e: GetCredentialInterruptedException) {
        throw CredentialError("INTERRUPTED")
      } catch (e: GetCredentialProviderConfigurationException) {
        throw CredentialError("UNSUPPORTED")
      } catch (e: GetCredentialUnsupportedException) {
        throw CredentialError("UNSUPPORTED")
      } catch (e: GoogleIdTokenParsingException) {
        throw CredentialError("INVALID_RESPONSE")
      } catch (e: GetCredentialException) {
        // Includes GetCredentialUnknownException, which is how a client ID /
        // package / SHA-1 mismatch usually surfaces.
        throw CredentialError("FAILED")
      } finally {
        inFlight.set(false)
      }
    }

    /** Clears Credential Manager's state for this app (account chooser next time). */
    AsyncFunction("signOut") Coroutine { ->
      val context = appContext.reactContext ?: return@Coroutine false
      try {
        CredentialManager.create(context).clearCredentialState(ClearCredentialStateRequest())
        true
      } catch (e: ClearCredentialException) {
        false
      }
    }
  }

  companion object {
    private val GOOGLE_ID_TOKEN_TYPES = setOf(
      GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL,
      // Credential type returned by the "Sign in with Google" button flow in some versions
      "com.google.android.libraries.identity.googleid.TYPE_GOOGLE_ID_TOKEN_SIWG_CREDENTIAL"
    )
  }
}

/** Error code only: platform messages may contain account details and are never forwarded. */
class CredentialError(code: String) : CodedException(code, code, null)
