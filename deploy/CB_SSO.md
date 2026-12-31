# CB Templates SSO

Deploy both repositories. Until enabled, the portal button uses the original library login.
Use the canonical HTTPS portal host (manualportal.store) for user login as well as OIDC.

## Lightsail

1. Install the portal requirements in its service virtual environment.
2. Generate a dedicated RSA private key outside the repository, for example:
   `(umask 077; openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out cb-oidc.pem)`.
   In the protected service environment set CB_SSO_ENABLED=true and CB_OIDC_PRIVATE_KEY
   to the PEM contents (literal backslash-n between lines is supported). Never send this key to the client.
3. With those same settings loaded, run `python manage.py migrate`.
4. In Django admin register one OAuth application: Confidential, Authorization code, RS256.
   Set redirect URIs to exactly https://qndydfl.pythonanywhere.com/bookmarks/sso/callback/
   and enable Skip authorization only for this trusted application. Keep client secret hashing on.
   Record the generated client ID and the original client secret before saving.
5. Restart Gunicorn. Confirm https://manualportal.store/o/.well-known/openid-configuration
   returns JSON with issuer https://manualportal.store/o.

## PythonAnywhere

1. Deploy manning_project including bookmarks/portal_sso.py and install its requirements.
2. Set CB_CLIENT_ID and CB_CLIENT_SECRET in its private environment and reload the web app.
   The web app must be able to reach the portal's discovery, JWKS and token URLs over HTTPS.
3. In a fresh browser session log in only to Manual Portal and click CB Templates.
   Confirm that the library opens and that a management page still requests the existing
   manning_project login. Without either login the library must still redirect to login.

The library grant lasts up to one hour and grants no workplace or admin role.
Logging out of the portal does not invalidate a previously issued library session.
For rollback disable CB_SSO_ENABLED on the portal and unset the two client settings
on PythonAnywhere, then restart/reload both applications.
