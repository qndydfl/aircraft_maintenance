// Keep this in sync with the viewer-only media rules in the viewer stylesheets.
window.getViewerMobileQuery = function () {
    return window.matchMedia(
        "(max-width: 50rem), (max-width: 50rem) and (orientation: portrait) and (pointer: coarse)",
    );
};

window.initMobileViewerNav = function (
    workspace,
    {
        onContents,
        onMenuChange,
        searchController,
        contentsSearchController,
    } = {},
) {
    const nav = document.querySelector("[data-mobile-viewer-nav]");
    const mobile = window.getViewerMobileQuery();
    const buttons = Array.from(
        nav.querySelectorAll("[data-mobile-viewer-button]"),
    );
    const panels = workspace.querySelectorAll("[data-mobile-viewer-panel]");
    const viewerButton = nav.querySelector(
        '[data-mobile-viewer-button="viewer"]',
    );
    const menuToggle = nav.querySelector("[data-mobile-viewer-menu-toggle]");
    const menu = nav.querySelector("[data-mobile-viewer-menu]");
    const searchToggle = nav.querySelector(
        "[data-mobile-viewer-search-toggle]",
    );

    function currentSearchController() {
        return workspace.dataset.mobileViewerPane === "contents" &&
            contentsSearchController
            ? contentsSearchController
            : searchController;
    }

    function syncSearchButton() {
        if (!searchToggle) return;
        const controller = currentSearchController();
        searchToggle.disabled = !controller;
        searchToggle.setAttribute(
            "aria-label",
            controller?.panel.getAttribute("aria-label") || "검색",
        );
        if (controller?.panel.ownerDocument === document) {
            searchToggle.setAttribute("aria-controls", controller.panel.id);
        } else {
            searchToggle.removeAttribute("aria-controls");
        }
    }

    function setSearch(open, restoreFocus = false) {
        const controller = currentSearchController();
        if (!searchToggle || !controller) return;
        const wasOpen = searchToggle.getAttribute("aria-expanded") === "true";
        if (wasOpen === open) return;
        const opened = controller.setOpen(open, () => setSearch(false, true));
        searchToggle.setAttribute("aria-expanded", String(open && opened));
        if (!open && restoreFocus) searchToggle.focus({ preventScroll: true });
    }

    function setSearchController(controller) {
        if (!searchToggle || controller === searchController) return;
        if (currentSearchController() === searchController) setSearch(false);
        searchController = controller;
        syncSearchButton();
    }

    function setMenu(open) {
        if (open) setSearch(false);
        menu.hidden = !open;
        workspace.toggleAttribute("data-mobile-viewer-menu-open", open);
        menuToggle.setAttribute("aria-expanded", String(open));
        menuToggle.classList.toggle("active", open);
        onMenuChange?.(open);
    }

    function setPane(pane) {
        if (workspace.dataset.mobileViewerPane !== pane) setSearch(false);
        workspace.dataset.mobileViewerPane = pane;
        syncSearchButton();

        buttons.forEach(function (button) {
            const active = button.dataset.mobileViewerButton === pane;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });

        panels.forEach(function (panel) {
            const inactive =
                mobile.matches && panel.dataset.mobileViewerPanel !== pane;
            if (inactive && panel.contains(document.activeElement)) {
                buttons
                    .find(
                        (button) => button.dataset.mobileViewerButton === pane,
                    )
                    .focus();
            }
            panel.inert = inactive;
        });

        if (mobile.matches && pane === "contents") onContents?.();
    }

    buttons.forEach(function (button) {
        button.addEventListener("click", function () {
            setMenu(false);
            setPane(button.dataset.mobileViewerButton);
        });
    });

    menuToggle.addEventListener("click", () => setMenu(menu.hidden));
    if (searchToggle) {
        searchToggle.addEventListener("click", function () {
            if (!currentSearchController() || !mobile.matches) return;
            if (searchToggle.getAttribute("aria-expanded") === "true") {
                setSearch(false);
                return;
            }
            setMenu(false);
            if (!contentsSearchController) setPane("viewer");
            setSearch(true);
        });
    }
    document.addEventListener("click", function (event) {
        if (!menu.hidden && !nav.contains(event.target)) {
            if (menu.contains(document.activeElement)) menuToggle.focus();
            setMenu(false);
        }
    });
    document.addEventListener(
        "keydown",
        function (event) {
            if (
                event.key === "Escape" &&
                searchToggle?.getAttribute("aria-expanded") === "true"
            ) {
                event.preventDefault();
                setSearch(false, true);
                return;
            }
            if (event.key === "Escape" && !menu.hidden) {
                event.preventDefault();
                setMenu(false);
                menuToggle.focus();
            }
        },
        true,
    );

    function syncViewport() {
        if (!mobile.matches) {
            setSearch(false);
            setMenu(false);
        }
        setPane(workspace.dataset.mobileViewerPane);
    }

    mobile.addEventListener("change", syncViewport);
    syncViewport();

    return {
        setSearchController,
        showContents() {
            setPane("contents");
        },
        enableViewer() {
            if (viewerButton) viewerButton.disabled = false;
        },
        showViewer() {
            viewerButton.disabled = false;
            setPane("viewer");
        },
    };
};

window.initMobilePdfResults = function (viewer) {
    // Keep search results in viewer-commandbar-center so the query and match
    // controls stay on one toolbar row across desktop and embedded viewers.
    return viewer.querySelector("[data-viewer-result-controls]") || null;
};

window.initMobilePdfSearch = function (viewer) {
    const input = viewer.querySelector("#viewer-search-input");
    return initViewerSearchTray(
        viewer,
        input,
        input?.closest(".viewer-search-panel"),
        viewer.querySelector("#mobile-pdf-search-panel"),
        "data-mobile-pdf-search-ready",
        "data-mobile-pdf-search-open",
    );
};

window.initMobileWorkspaceSearch = function (workspace) {
    const input = workspace.querySelector(".manual-workspace-search-input");
    return initViewerSearchTray(
        workspace,
        input,
        input?.closest("form"),
        workspace.querySelector("#mobile-workspace-search-panel"),
        null,
        "data-mobile-workspace-search-open",
    );
};

function initViewerSearchTray(
    viewer,
    input,
    controls,
    tray,
    readyAttr,
    openAttr,
) {
    if (!input || !controls || !tray) return null;

    const origin = document.createComment("Viewer search controls");
    const movesFromToolbar = !tray.contains(controls);
    if (movesFromToolbar) {
        controls.before(origin);
        if (readyAttr) viewer.setAttribute(readyAttr, "");
    }
    const mobile = window.getViewerMobileQuery();
    const chapterFrame =
        window.frameElement?.id === "chapter-viewer-frame"
            ? window.frameElement
            : null;
    // An iframe's own VisualViewport does not report the outer soft keyboard.
    const hostWindow = chapterFrame ? window.parent : window;
    const viewport = hostWindow.visualViewport;
    let restingViewport;
    let positionFrame = null;
    let requestClose;

    function hostSize() {
        const root = hostWindow.document.documentElement;
        return { width: root.clientWidth, height: root.clientHeight };
    }

    function placeTray() {
        const size = hostSize();
        // A rotation starts a new baseline. Retain the unoccluded height across
        // resizes so browsers that resize the layout viewport are covered too.
        if (
            !restingViewport ||
            restingViewport.width !== size.width ||
            size.height > restingViewport.height
        ) {
            restingViewport = size;
        }
        const visibleTop = viewport?.offsetTop ?? 0;
        const visibleHeight = viewport?.height ?? size.height;
        const visibleBottom = Math.min(size.height, visibleTop + visibleHeight);
        const frameTop = chapterFrame
            ? chapterFrame.getBoundingClientRect().top + chapterFrame.clientTop
            : 0;
        const frameBottom = frameTop + document.documentElement.clientHeight;
        const overlap = Math.max(0, Math.ceil(frameBottom - visibleBottom));
        const keyboardOpen =
            size.height - visibleHeight >= 48 ||
            restingViewport.height - size.height >= 64;

        tray.toggleAttribute("data-keyboard-visible", keyboardOpen);
        const pageNav = viewer.querySelector(".mobile-page-nav");
        let bottomOffset = 0;

        if (keyboardOpen) {
            // Keep the search field immediately above the soft keyboard.
            bottomOffset = Math.max(0, overlap) + 6;
        } else if (pageNav) {
            // When the keyboard is closed, overlay the normal page controls.
            const pageNavRect = pageNav.getBoundingClientRect();
            bottomOffset = Math.max(
                0,
                Math.round(window.innerHeight - pageNavRect.bottom),
            );
        }

        tray.style.setProperty("top", "auto", "important");
        tray.style.setProperty(
            "bottom",
            `${bottomOffset}px`,
            "important",
        );
        tray.style.setProperty("--viewer-search-keyboard", `${overlap}px`);
        tray.style.setProperty(
            "--viewer-search-visible-height",
            `${Math.max(
                0,
                Math.min(frameBottom, visibleBottom) -
                    Math.max(frameTop, visibleTop),
            )}px`,
        );
    }

    function followKeyboard() {
        if (tray.hidden || positionFrame !== null) return;
        positionFrame = window.requestAnimationFrame(() => {
            positionFrame = null;
            placeTray();
        });
    }

    function watchKeyboard(watch) {
        const method = watch ? "addEventListener" : "removeEventListener";
        viewport?.[method]("resize", followKeyboard);
        viewport?.[method]("scroll", followKeyboard);
        hostWindow[method]("resize", followKeyboard);
        hostWindow[method]("scroll", followKeyboard);
        if (chapterFrame) window[method]("resize", followKeyboard);
        if (!watch && positionFrame !== null) {
            window.cancelAnimationFrame(positionFrame);
            positionFrame = null;
        }
    }

    tray.querySelector("[data-mobile-viewer-search-close]").addEventListener(
        "click",
        () => requestClose?.(),
    );
    tray.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        requestClose?.();
    });
    mobile.addEventListener("change", () => {
        if (!mobile.matches && !tray.hidden) requestClose?.();
    });
    window.addEventListener("pagehide", () => watchKeyboard(false));
    window.addEventListener("pageshow", () => {
        if (!tray.hidden) {
            watchKeyboard(true);
            followKeyboard();
        }
    });

    return {
        panel: tray,
        setOpen(open, onClose) {
            if (open && !mobile.matches) return false;
            if (open) {
                requestClose = onClose;
                if (movesFromToolbar) tray.prepend(controls);
                tray.hidden = false;
                viewer.setAttribute(openAttr, "");
                restingViewport = hostSize();
                watchKeyboard(true);
                placeTray();
                input.focus({ preventScroll: true });
                followKeyboard();
            } else {
                if (tray.contains(document.activeElement))
                    document.activeElement.blur();
                tray.hidden = true;
                if (movesFromToolbar) origin.after(controls);
                viewer.removeAttribute(openAttr);
                tray.style.removeProperty("top");
                tray.style.removeProperty("bottom");
                watchKeyboard(false);
                tray.removeAttribute("data-keyboard-visible");
                requestClose = null;
            }
            return open;
        },
    };
}
