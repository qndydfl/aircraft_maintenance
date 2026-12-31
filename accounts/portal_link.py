"""Allow an approved Manual Portal account to request a Manning read-only view."""

from urllib.parse import urlencode

from django.conf import settings
from django.core import signing
from django.http import Http404, HttpResponseForbidden
from django.shortcuts import redirect
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_safe


MANNING_ORIGIN = "https://qndydfl.pythonanywhere.com"
MANNING_RETURN = f"{MANNING_ORIGIN}/manning/portal-return/"
CHALLENGE_SALT = "manning.portal.challenge.v1"
TICKET_SALT = "manning.portal.ticket.v1"
GROUP_NAME = "manning-readers"


def _can_read(user):
    return user.is_authenticated and user.is_active and user.groups.filter(name=GROUP_NAME).exists()


def manning_session_link(request):
    """Optionally show one configured session link on the Portal home page."""
    session_id = settings.MANNING_PORTAL_HOME_SESSION_ID
    if (
        len(settings.MANNING_PORTAL_LINK_KEY) >= 43
        and session_id.isascii() and session_id.isdecimal() and 0 < len(session_id) <= 18
        and request.resolver_match and request.resolver_match.url_name == "home"
        and _can_read(request.user)
        and int(session_id) > 0
    ):
        return {"manning_portal_session_url": f"{MANNING_ORIGIN}/manning/portal-entry/{session_id}/"}
    return {}


@never_cache
@require_safe
def authorize_manning(request):
    key = settings.MANNING_PORTAL_LINK_KEY
    if len(key) < 43:
        raise Http404
    if request.method != "GET" or not request.user.is_authenticated or not request.user.is_active:
        return HttpResponseForbidden("Manual Portal에 로그인한 탭에서 세션 링크를 다시 열어 주세요.")
    if not _can_read(request.user):
        return HttpResponseForbidden("이 계정에는 Manning 세션 조회 권한이 없습니다.")

    try:
        flow = signing.loads(
            request.GET.get("request", ""), key=key, salt=CHALLENGE_SALT, max_age=120, fallback_keys=[]
        )
    except signing.BadSignature:
        return HttpResponseForbidden("세션 링크가 만료되었거나 올바르지 않습니다.")
    if (
        not isinstance(flow, dict)
        or type(flow.get("session_id")) is not int
        or flow["session_id"] < 1
        or not isinstance(flow.get("nonce"), str)
        or len(flow["nonce"]) != 43
    ):
        return HttpResponseForbidden("올바르지 않은 세션 조회 요청입니다.")

    ticket = signing.dumps({"sub": str(request.user.pk), "flow": flow}, key=key, salt=TICKET_SALT)
    response = redirect(f"{MANNING_RETURN}#{urlencode({'ticket': ticket})}")
    response["Referrer-Policy"] = "no-referrer"
    return response
