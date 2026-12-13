window.initMobileViewerNav = function (workspace, { onContents, onMenuChange } = {}) {
    const nav = document.querySelector("[data-mobile-viewer-nav]");
    const mobile = window.matchMedia("(max-width: 48rem)");
    const buttons = Array.from(nav.querySelectorAll("[data-mobile-viewer-button]"));
    const panels = workspace.querySelectorAll("[data-mobile-viewer-panel]");
    const viewerButton = nav.querySelector('[data-mobile-viewer-button="viewer"]');
    const menuToggle = nav.querySelector("[data-mobile-viewer-menu-toggle]");
    const menu = nav.querySelector("[data-mobile-viewer-menu]");

    function setMenu(open) {
        menu.hidden = !open;
        workspace.toggleAttribute("data-mobile-viewer-menu-open", open);
        menuToggle.setAttribute("aria-expanded", String(open));
        menuToggle.classList.toggle("active", open);
        onMenuChange?.(open);
    }

    function setPane(pane) {
        workspace.dataset.mobileViewerPane = pane;

        buttons.forEach(function (button) {
            const active = button.dataset.mobileViewerButton === pane;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });

        panels.forEach(function (panel) {
            const inactive = mobile.matches && panel.dataset.mobileViewerPanel !== pane;
            if (inactive && panel.contains(document.activeElement)) {
                buttons.find((button) => button.dataset.mobileViewerButton === pane).focus();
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
    document.addEventListener("click", function (event) {
        if (!menu.hidden && !nav.contains(event.target)) {
            if (menu.contains(document.activeElement)) menuToggle.focus();
            setMenu(false);
        }
    });
    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && !menu.hidden) {
            event.preventDefault();
            setMenu(false);
            menuToggle.focus();
        }
    }, true);

    function syncViewport() {
        if (!mobile.matches) setMenu(false);
        setPane(workspace.dataset.mobileViewerPane);
    }

    mobile.addEventListener("change", syncViewport);
    syncViewport();

    return {
        showViewer() {
            viewerButton.disabled = false;
            setPane("viewer");
        },
    };
};
