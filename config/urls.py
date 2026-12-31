from django.contrib import admin
from django.urls import path
from django.urls import include

from django.conf import settings
from django.conf.urls.static import static
from django.views.decorators.cache import never_cache
from django.views.generic import TemplateView
from django.views.generic import RedirectView


urlpatterns = [
    path("cb-library/", RedirectView.as_view(url=(
        "https://qndydfl.pythonanywhere.com/bookmarks/sso/start/"
        if settings.CB_SSO_ENABLED else
        "https://qndydfl.pythonanywhere.com/bookmarks/cb-templates/library/"
    )), name="cb_library_entry"),

    path(
        "service-worker.js",
        never_cache(
            TemplateView.as_view(
                template_name="service-worker.js",
                content_type="application/javascript",
            )
        ),
        name="service_worker",
    ),

    path("admin/", admin.site.urls ),

    path("", include("manuals.urls")),

    path("accounts/", include("accounts.urls")),

    path("dispatch/", include("dispatch.urls")),

] 

if settings.CB_SSO_ENABLED:
    from oauth2_provider import urls as provider
    # Register protocol endpoints only; applications are managed by staff.
    urlpatterns.append(path("o/", include((provider.base_urlpatterns + provider.oidc_urlpatterns, "oauth2_provider"))))

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
