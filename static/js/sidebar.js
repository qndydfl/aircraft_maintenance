document.addEventListener("DOMContentLoaded", function () {
    const body = document.body;
    const sidebar = document.getElementById("app-sidebar");
    const openButtons = document.querySelectorAll("[data-sidebar-open]");
    const closeButtons = document.querySelectorAll("[data-sidebar-close]");
    const collapseButton = document.querySelector("[data-sidebar-collapse]");
    const mobileQuery = window.matchMedia("(max-width: 49rem)");

    if (!sidebar) {
        return;
    }

    function setDrawerOpen(isOpen) {
        body.classList.toggle("sidebar-drawer-open", isOpen);
        openButtons.forEach(function (button) {
            button.setAttribute("aria-expanded", isOpen ? "true" : "false");
        });
    }

    function syncCollapsedState() {
        if (mobileQuery.matches) {
            body.classList.remove("sidebar-collapsed");
            return;
        }

        body.classList.toggle(
            "sidebar-collapsed",
            window.localStorage.getItem("manualPortalSidebarCollapsed") === "1",
        );
    }

    openButtons.forEach(function (button) {
        button.addEventListener("click", function () {
            setDrawerOpen(true);
        });
    });

    closeButtons.forEach(function (button) {
        button.addEventListener("click", function () {
            setDrawerOpen(false);
        });
    });

    sidebar.querySelectorAll("a[href]").forEach(function (link) {
        link.addEventListener("click", function () {
            if (mobileQuery.matches) {
                setDrawerOpen(false);
            }
        });
    });

    sidebar
        .querySelectorAll(".sidebar-tree-root > summary")
        .forEach(function (summary) {
            summary.addEventListener("click", function (event) {
                if (
                    !mobileQuery.matches &&
                    body.classList.contains("sidebar-collapsed")
                ) {
                    event.preventDefault();
                    body.classList.remove("sidebar-collapsed");
                    window.localStorage.setItem(
                        "manualPortalSidebarCollapsed",
                        "0",
                    );
                    summary.parentElement.open = true;
                }
            });
        });

    function focusSearchInput() {
        if (
            ["#manual-search-query", "#dispatch-search-query"].includes(
                window.location.hash,
            )
        ) {
            const input = document.getElementById(
                window.location.hash.slice(1),
            );
            if (input) {
                input.focus();
            }
        }
    }

    focusSearchInput();
    window.addEventListener("hashchange", focusSearchInput);

    if (collapseButton) {
        collapseButton.addEventListener("click", function () {
            const collapsed = !body.classList.contains("sidebar-collapsed");
            body.classList.toggle("sidebar-collapsed", collapsed);
            window.localStorage.setItem(
                "manualPortalSidebarCollapsed",
                collapsed ? "1" : "0",
            );
            collapseButton.setAttribute(
                "aria-label",
                collapsed ? "Expand navigation" : "Collapse navigation",
            );
            collapseButton.title = collapsed
                ? "Expand navigation"
                : "Collapse navigation";
        });
    }

    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") {
            setDrawerOpen(false);
        }
    });

    function handleViewportChange() {
        setDrawerOpen(false);
        syncCollapsedState();
    }

    if (typeof mobileQuery.addEventListener === "function") {
        mobileQuery.addEventListener("change", handleViewportChange);
    } else {
        mobileQuery.addListener(handleViewportChange);
    }

    syncCollapsedState();
});
