const CACHE_NAME = "manual-portal-static-v308";

const STATIC_ASSETS = [
    "/static/manifest.webmanifest",
    "/static/icons/app-icon.svg",
    "/static/icons/app-icon-192.png",
    "/static/icons/app-icon-512.png",
    "/static/icons/apple-touch-icon.png",
    "/static/icons/maintenance-aircraft.svg",
    "/static/css/typography.css",
    "/static/css/base.css",
    "/static/css/aircraft_manual_detail.css",
    "/static/css/calculator.css",
    "/static/css/delete.css",
    "/static/css/dispatch.css",
    "/static/css/form.css",
    "/static/css/manual_library.css",
    "/static/css/list.css",
    "/static/css/manual_detail.css",
    "/static/css/manual_pdf_viewer.css",
    "/static/css/mobile_viewer_nav.css",
    "/static/css/manual_search.css",
    "/static/css/manual_search_select.css",
    "/static/css/portal_home.css",
    "/static/css/portal_components.css",
    "/static/css/app_responsive.css",
    "/static/css/sidebar_layout.css",
    "/static/js/base.js",
    "/static/js/portal_home.js",
    "/static/js/sidebar.js",
    "/static/js/mobile_viewer_nav.js",
];

self.addEventListener("install", function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            return cache.addAll(STATIC_ASSETS);
        })
    );

    self.skipWaiting();
});

self.addEventListener("activate", function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(
                keys
                    .filter(function (key) {
                        return key !== CACHE_NAME;
                    })
                    .map(function (key) {
                        return caches.delete(key);
                    })
            );
        })
    );

    self.clients.claim();
});

self.addEventListener("fetch", function (event) {
    const request = event.request;

    if (request.method !== "GET") {
        return;
    }

    const url = new URL(request.url);

    if (url.origin !== self.location.origin) {
        return;
    }

    if (!url.pathname.startsWith("/static/")) {
        return;
    }

    event.respondWith(
        fetch(new Request(request, { cache: "reload" }))
            .then(function (response) {
                if (!response || response.status !== 200) {
                    return response;
                }

                const responseCopy = response.clone();

                caches.open(CACHE_NAME).then(function (cache) {
                    cache.put(request, responseCopy);
                });

                return response;
            })
            .catch(function () {
                return caches.match(request);
            })
    );
});
