document.addEventListener("DOMContentLoaded", function () {
    const workspace = document.querySelector("[data-chapter-workspace]");

    if (!workspace) {
        return;
    }

    const searchInput = workspace.querySelector(
        ".manual-workspace-search-input",
    );
    const clearInput = workspace.querySelector("[data-search-input-clear]");
    if (searchInput && clearInput) {
        const syncClearInput = () => {
            clearInput.hidden = searchInput.value.length === 0;
        };
        searchInput.addEventListener("input", syncClearInput);
        window.addEventListener("pageshow", syncClearInput);
        clearInput.addEventListener("click", () => {
            searchInput.value = "";
            syncClearInput();
            searchInput.form?.requestSubmit();
        });
        syncClearInput();
    }

    /* =================================================
           Elements
        ================================================= */

    const frame = document.getElementById("chapter-viewer-frame");

    const loading = workspace.querySelector("[data-chapter-viewer-loading]");
    const viewerEmpty = workspace.querySelector("[data-chapter-viewer-empty]");

    const chapterLinks = workspace.querySelectorAll(
        "[data-chapter-viewer-link]",
    );

    const chapterGroupToggles = workspace.querySelectorAll(
        "[data-chapter-group-toggle]",
    );

    const viewerChapter = workspace.querySelector("[data-viewer-chapter]");

    const viewerMatch = workspace.querySelector("[data-viewer-match]");

    const viewerStatus = workspace.querySelector("[data-viewer-status]");
    const workspaceSidebar = workspace.querySelector(
        ".manual-workspace-sidebar",
    );
    const workspaceResizer = workspace.querySelector(
        "[data-workspace-resizer]",
    );
    const workspaceSidebarToggle = workspace.querySelector(
        "[data-workspace-sidebar-toggle]",
    );

    const mobileQuery = window.getViewerMobileQuery();
    const sidebarWidthStorageKey = "manualChapterSidebarWidthV1";
    const sidebarCollapsedStorageKey = "manualChapterSidebarCollapsedV1";
    const outlineCache = new Map();
    let activeChapterId = "";
    let activePageNumber = null;
    let mergedViewerReady = false;

    /* =================================================
           Resizable Sidebar
        ================================================= */

    function getSidebarWidthLimits() {
        const workspaceWidth = workspace.getBoundingClientRect().width;

        return {
            min: 280,
            max: Math.max(280, Math.min(640, workspaceWidth * 0.55)),
        };
    }

    function setSidebarWidth(width, persist) {
        if (!Number.isFinite(width)) {
            return;
        }

        const limits = getSidebarWidthLimits();
        const nextWidth = Math.round(
            Math.min(limits.max, Math.max(limits.min, width)),
        );

        workspace.style.setProperty(
            "--workspace-sidebar-width",
            nextWidth + "px",
        );

        if (workspaceResizer) {
            workspaceResizer.setAttribute("aria-valuemax", String(limits.max));
            workspaceResizer.setAttribute("aria-valuenow", String(nextWidth));
        }

        if (persist) {
            try {
                window.localStorage.setItem(
                    sidebarWidthStorageKey,
                    String(nextWidth),
                );
            } catch (error) {
                // Storage may be unavailable in private browsing mode.
            }
        }
    }

    function getCurrentSidebarWidth() {
        if (workspaceSidebar) {
            const renderedWidth =
                workspaceSidebar.getBoundingClientRect().width;

            if (renderedWidth > 0) {
                return renderedWidth;
            }
        }

        return 320;
    }

    function setSidebarCollapsed(collapsed, persist) {
        workspace.classList.toggle("is-sidebar-collapsed", collapsed);

        if (workspaceSidebarToggle) {
            workspaceSidebarToggle.setAttribute(
                "aria-expanded",
                collapsed ? "false" : "true",
            );
            workspaceSidebarToggle.setAttribute(
                "aria-label",
                collapsed ? "Show chapter sidebar" : "Hide chapter sidebar",
            );
            workspaceSidebarToggle.title = collapsed
                ? "Show chapter sidebar"
                : "Hide chapter sidebar";
        }

        if (persist) {
            try {
                window.localStorage.setItem(
                    sidebarCollapsedStorageKey,
                    collapsed ? "true" : "false",
                );
            } catch (error) {
                // Storage may be unavailable in private browsing mode.
            }
        }
    }

    if (workspaceResizer) {
        let savedWidth = 0;
        let sidebarCollapsed = false;

        try {
            savedWidth = Number(
                window.localStorage.getItem(sidebarWidthStorageKey),
            );
            sidebarCollapsed =
                window.localStorage.getItem(sidebarCollapsedStorageKey) ===
                "true";
        } catch (error) {
            // Keep the CSS default when storage is unavailable.
        }

        setSidebarWidth(
            Number.isFinite(savedWidth) && savedWidth > 0
                ? savedWidth
                : getCurrentSidebarWidth(),
            false,
        );
        setSidebarCollapsed(sidebarCollapsed, false);

        if (workspaceSidebarToggle) {
            workspaceSidebarToggle.addEventListener("click", function (event) {
                event.preventDefault();
                event.stopPropagation();
                setSidebarCollapsed(
                    !workspace.classList.contains("is-sidebar-collapsed"),
                    true,
                );
            });
        }

        workspaceResizer.addEventListener("pointerdown", function (event) {
            if (
                mobileQuery.matches ||
                event.button !== 0 ||
                event.target.closest("[data-workspace-sidebar-toggle]") ||
                workspace.classList.contains("is-sidebar-collapsed")
            ) {
                return;
            }

            event.preventDefault();
            workspaceResizer.setPointerCapture(event.pointerId);
            workspace.classList.add("is-resizing");
            document.body.classList.add("manual-workspace-resizing");
        });

        workspaceResizer.addEventListener("pointermove", function (event) {
            if (!workspaceResizer.hasPointerCapture(event.pointerId)) {
                return;
            }

            const workspaceLeft = workspace.getBoundingClientRect().left;
            setSidebarWidth(event.clientX - workspaceLeft, false);
        });

        function finishSidebarResize(event) {
            if (!workspaceResizer.hasPointerCapture(event.pointerId)) {
                return;
            }

            workspaceResizer.releasePointerCapture(event.pointerId);
            workspace.classList.remove("is-resizing");
            document.body.classList.remove("manual-workspace-resizing");

            setSidebarWidth(getCurrentSidebarWidth(), true);
        }

        workspaceResizer.addEventListener("pointerup", finishSidebarResize);
        workspaceResizer.addEventListener("pointercancel", finishSidebarResize);

        workspaceResizer.addEventListener("keydown", function (event) {
            const currentWidth = getCurrentSidebarWidth();
            const limits = getSidebarWidthLimits();
            let nextWidth = currentWidth;

            if (event.key === "ArrowLeft") {
                nextWidth -= 16;
            } else if (event.key === "ArrowRight") {
                nextWidth += 16;
            } else if (event.key === "Home") {
                nextWidth = limits.min;
            } else if (event.key === "End") {
                nextWidth = limits.max;
            } else {
                return;
            }

            event.preventDefault();
            setSidebarWidth(nextWidth, true);
        });

        window.addEventListener("resize", function () {
            if (
                !mobileQuery.matches &&
                !workspace.classList.contains("is-sidebar-collapsed")
            ) {
                setSidebarWidth(getCurrentSidebarWidth(), false);
            }
        });
    }

    function syncViewerMenu(open) {
        frame?.contentWindow?.postMessage(
            { source: "manual-chapter-workspace", type: "viewer-menu", open },
            window.location.origin,
        );
    }

    const contentsSearchController =
        window.initMobileWorkspaceSearch?.(workspace);
    const mobileViewerNav = window.initMobileViewerNav(workspace, {
        onMenuChange: syncViewerMenu,
        contentsSearchController,
    });
    if (contentsSearchController)
        workspace.setAttribute("data-mobile-workspace-search-ready", "");

    function syncViewerSearch() {
        let controller = null;
        try {
            controller = frame?.contentWindow?.mobilePdfSearch || null;
        } catch {
            // An external or failed frame cannot expose in-document search.
        }
        mobileViewerNav.setSearchController(controller);
    }

    // IPC titles wrap at narrower widths, so stack the section below the actual header.
    const chapterGroupHeaders = workspace.querySelectorAll(
        "[data-chapter-group] > .manual-workspace-chapter-group-header",
    );
    function measureChapterGroupHeader(header) {
        header.parentElement.style.setProperty(
            "--chapter-group-header-height",
            `${header.getBoundingClientRect().height}px`,
        );
    }

    if (chapterGroupHeaders.length) {
        chapterGroupHeaders.forEach(measureChapterGroupHeader);
        if (typeof ResizeObserver === "function") {
            const headerObserver = new ResizeObserver((entries) => {
                entries.forEach(({ target }) =>
                    measureChapterGroupHeader(target),
                );
            });
            chapterGroupHeaders.forEach((header) =>
                headerObserver.observe(header, { box: "border-box" }),
            );
        } else {
            window.addEventListener("resize", () => {
                chapterGroupHeaders.forEach(measureChapterGroupHeader);
            });
        }
    }

    function setChapterGroupExpanded(toggle, expanded) {
        const group = toggle ? toggle.closest("[data-chapter-group]") : null;
        const items = group
            ? group.querySelector(
                  ":scope > .manual-workspace-chapter-group-items",
              )
            : null;

        if (!items) {
            return;
        }

        items.hidden = !expanded;
        toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    }

    function expandChapterGroupForLink(link) {
        const group = link ? link.closest("[data-chapter-group]") : null;
        const toggle = group
            ? group.querySelector(":scope > [data-chapter-group-toggle]")
            : null;

        if (toggle) {
            setChapterGroupExpanded(toggle, true);
        }
    }

    chapterGroupToggles.forEach(function (toggle) {
        toggle.addEventListener("click", function () {
            const isExpanded = toggle.getAttribute("aria-expanded") === "true";

            if (isExpanded) {
                setChapterGroupExpanded(toggle, false);
                return;
            }

            setChapterGroupExpanded(toggle, true);

            // Opening a chapter group should also activate its first chapter
            // so mobile users do not need a second tap on a subchapter first.
            const firstChapterLink = toggle
                .closest("[data-chapter-group]")
                ?.querySelector("[data-chapter-viewer-link]");
            firstChapterLink?.click();
        });
    });

    /* =================================================
           Loading
        ================================================= */

    function showFrameLoading() {
        if (loading) {
            loading.classList.remove("is-hidden");
        }

        if (viewerEmpty) {
            viewerEmpty.hidden = true;
        }

        if (frame) {
            frame.dataset.hasViewer = "true";
            frame.classList.remove("is-empty");
        }

        if (viewerStatus) {
            viewerStatus.textContent = "LOADING";

            viewerStatus.classList.add("is-loading");
        }
    }

    function hideFrameLoading() {
        if (loading) {
            loading.classList.add("is-hidden");
        }

        if (viewerStatus) {
            viewerStatus.textContent = "READY";

            viewerStatus.classList.remove("is-loading");
        }
    }

    /* =================================================
           Chapter ID from URL
        ================================================= */

    function getChapterId(url) {
        if (!url) {
            return "";
        }

        try {
            const parsedUrl = new URL(url, window.location.href);

            const match = parsedUrl.pathname.match(
                /\/manual-chapters\/(\d+)\/pdf\/viewer\/?/,
            );

            return match ? match[1] : "";
        } catch (error) {
            return "";
        }
    }

    /* =================================================
    Workspace URL State
    ================================================= */

    function updateWorkspaceUrl(chapterId, pageNumber) {
        const url = new URL(window.location.href);

        /* Chapter */

        if (chapterId) {
            url.searchParams.set("chapter", chapterId);
        }

        /* Page */

        const parsedPage = Number(pageNumber);

        if (Number.isFinite(parsedPage) && parsedPage >= 1) {
            url.searchParams.set("page", parsedPage);
        }

        window.history.replaceState(
            {
                chapter: chapterId || null,

                page: Number.isFinite(parsedPage) ? parsedPage : null,
            },
            "",
            url.href,
        );
    }

    /* =================================================
           Chapter title
        ================================================= */

    function getChapterTitle(link) {
        if (!link) {
            return "";
        }

        const task = link.dataset.chapterTask || "";

        if (task) {
            return task;
        }

        const titleElement = link.querySelector(
            ".manual-workspace-chapter-main strong",
        );

        if (!titleElement) {
            return "";
        }

        return titleElement.textContent.replace(/\s+/g, " ").trim();
    }

    /* =================================================
           PDF outline below active chapter
        ================================================= */

    function getOutlineContainer(link, chapterId) {
        const mergedNode = link.closest("[data-merged-chapter]");
        if (mergedNode)
            return mergedNode.querySelector(".manual-workspace-subchapters");
        let container = link.nextElementSibling;

        if (
            container &&
            container.classList.contains("manual-workspace-subchapters")
        ) {
            return container;
        }

        container = document.createElement("div");
        container.className = "manual-workspace-subchapters";
        container.dataset.outlineChapterId = chapterId;
        container.hidden = true;
        link.insertAdjacentElement("afterend", container);

        return container;
    }

    function setOutlineNodeExpanded(node, expanded) {
        if (!node) {
            return;
        }

        const children = node.querySelector(
            ":scope > .manual-workspace-subchapter-children",
        );
        const toggle = node.querySelector(
            ":scope > .manual-workspace-subchapter-row > .manual-workspace-subchapter-toggle",
        );

        if (!children || !toggle) {
            return;
        }

        children.hidden = !expanded;
        toggle.classList.toggle("is-expanded", expanded);
        toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
        toggle.setAttribute(
            "aria-label",
            expanded ? "하위 목차 접기" : "하위 목차 펼치기",
        );
    }

    function collapseOutlineBranches(container) {
        container
            .querySelectorAll(".manual-workspace-subchapter-node")
            .forEach(function (node) {
                setOutlineNodeExpanded(node, false);
            });
    }

    function expandActiveOutlinePath(button) {
        let node = button
            ? button.closest(".manual-workspace-subchapter-node")
            : null;

        if (node) {
            setOutlineNodeExpanded(node, true);
        }

        while (node) {
            const parentChildren = node.parentElement;

            if (
                !parentChildren ||
                !parentChildren.classList.contains(
                    "manual-workspace-subchapter-children",
                )
            ) {
                break;
            }

            const parentNode = parentChildren.parentElement;

            setOutlineNodeExpanded(parentNode, true);
            node = parentNode;
        }
    }

    function syncActiveSubchapter(chapterId, pageNumber) {
        if (!chapterId || !Number.isFinite(Number(pageNumber))) {
            return;
        }

        const link = Array.from(chapterLinks).find(function (item) {
            return (
                String(item.dataset.chapterId || getChapterId(item.href)) ===
                String(chapterId)
            );
        });

        if (!link) {
            return;
        }

        const container = getOutlineContainer(link, chapterId);
        const buttons = Array.from(
            container.querySelectorAll("[data-outline-page]"),
        );
        let activeButton = null;

        buttons.forEach(function (button) {
            const outlinePage = Number(button.dataset.outlinePage);

            if (outlinePage <= Number(pageNumber)) {
                activeButton = button;
            }
        });

        if (!activeButton && buttons.length) {
            activeButton = buttons[0];
        }

        buttons.forEach(function (button) {
            const isActive = button === activeButton;

            button.classList.toggle("is-active", isActive);

            if (isActive) {
                button.setAttribute("aria-current", "page");
            } else {
                button.removeAttribute("aria-current");
            }
        });

        collapseOutlineBranches(container);
        expandActiveOutlinePath(activeButton);
    }

    function buildOutlineTree(outline) {
        const roots = [];
        const stack = [];

        outline.forEach(function (entry) {
            const depth = Math.max(0, Math.min(Number(entry.depth) || 0, 6));
            const node = {
                title: entry.title || "Untitled",
                pageNumber: entry.pageNumber,
                depth: depth,
                children: [],
            };

            while (stack.length > depth) {
                stack.pop();
            }

            if (stack.length) {
                stack[stack.length - 1].children.push(node);
            } else {
                roots.push(node);
            }

            stack.push(node);
        });

        return roots;
    }

    function goToOutlinePage(chapterId, pageNumber, showViewer = true) {
        const targetLink = Array.from(chapterLinks).find(
            (link) => String(link.dataset.chapterId) === String(chapterId),
        );
        if (
            targetLink &&
            targetLink.closest("[data-merged-chapter]") &&
            !mergedViewerReady
        ) {
            const url = new URL(targetLink.href, window.location.href);
            url.searchParams.set("page", pageNumber);
            showFrameLoading();
            mobileViewerNav.setSearchController(null);
            frame.src = url.href;
            activePageNumber = pageNumber;
            setActiveChapter(chapterId);
            updateWorkspaceUrl(chapterId, pageNumber);
            if (showViewer) mobileViewerNav.showViewer();
            else mobileViewerNav.showContents();
            return;
        }
        activePageNumber = pageNumber;
        syncActiveSubchapter(chapterId, pageNumber);

        updateWorkspaceUrl(chapterId, pageNumber);
        frame.contentWindow.postMessage(
            {
                source: "manual-chapter-workspace",
                type: "go-to-page",
                chapterId: chapterId,
                pageNumber: pageNumber,
            },
            window.location.origin,
        );

        if (showViewer) mobileViewerNav.showViewer();
        else mobileViewerNav.showContents();
    }

    function createOutlineNode(node, chapterId) {
        const wrapper = document.createElement("div");
        const row = document.createElement("div");
        const pageNumber = Number(node.pageNumber);
        const hasPage = Number.isFinite(pageNumber) && pageNumber >= 1;
        const hasChildren = node.children.length > 0;
        const toggle = document.createElement("button");
        const item = document.createElement("button");
        const title = document.createElement("span");

        wrapper.className = "manual-workspace-subchapter-node";
        row.className = "manual-workspace-subchapter-row";
        toggle.type = "button";
        toggle.className = "manual-workspace-subchapter-toggle";
        toggle.innerHTML =
            '<span class="manual-workspace-arrow" aria-hidden="true">›</span>';
        item.type = "button";
        item.className = "manual-workspace-subchapter";
        title.className = "manual-workspace-subchapter-title";
        title.textContent = node.title;

        if (hasChildren) {
            toggle.setAttribute("aria-expanded", "false");
            toggle.setAttribute("aria-label", "하위 목차 펼치기");
            toggle.addEventListener("click", function () {
                const children = wrapper.querySelector(
                    ":scope > .manual-workspace-subchapter-children",
                );

                setOutlineNodeExpanded(wrapper, children.hidden);
            });
        } else {
            toggle.classList.add("is-placeholder");
            toggle.tabIndex = -1;
            toggle.setAttribute("aria-hidden", "true");
        }

        if (hasChildren) {
            item.classList.add("is-parent");
        }

        if (!hasPage) {
            item.classList.add("is-heading");
        } else {
            const page = document.createElement("span");

            item.dataset.outlinePage = pageNumber;
            page.className = "manual-workspace-subchapter-page";
            const mergedNode = workspace.querySelector(
                '[data-merged-chapter] [data-chapter-id="' + chapterId + '"]',
            );
            const start = mergedNode
                ? Number(
                      mergedNode.closest("[data-merged-chapter]").dataset
                          .pageStart,
                  )
                : 1;
            page.textContent = start + pageNumber - 1;
            item.appendChild(title);
            item.appendChild(page);
            item.addEventListener("click", function () {
                goToOutlinePage(chapterId, pageNumber, true);
            });
        }

        if (!hasPage) {
            item.appendChild(title);

            if (hasChildren) {
                item.addEventListener("click", function () {
                    const children = wrapper.querySelector(
                        ":scope > .manual-workspace-subchapter-children",
                    );

                    setOutlineNodeExpanded(wrapper, children.hidden);
                });
            }
        }

        row.appendChild(toggle);
        row.appendChild(item);
        wrapper.appendChild(row);

        if (hasChildren) {
            const children = document.createElement("div");

            children.className = "manual-workspace-subchapter-children";
            children.hidden = true;
            node.children.forEach(function (child) {
                children.appendChild(createOutlineNode(child, chapterId));
            });
            wrapper.appendChild(children);
        }

        return wrapper;
    }

    function renderChapterOutline(chapterId, forceRender) {
        const link = Array.from(chapterLinks).find(function (item) {
            return (
                String(item.dataset.chapterId || getChapterId(item.href)) ===
                String(chapterId)
            );
        });

        document
            .querySelectorAll(".manual-workspace-subchapters")
            .forEach(function (container) {
                if (!container.closest("[data-merged-chapter]")) {
                    container.hidden =
                        container.dataset.outlineChapterId !==
                            String(chapterId) ||
                        container.dataset.userCollapsed === "true";
                }
            });

        if (!link || !outlineCache.has(String(chapterId))) {
            return;
        }

        const outline = outlineCache.get(String(chapterId));
        const container = getOutlineContainer(link, chapterId);

        if (container.dataset.userCollapsed === "true") {
            return;
        }

        container.hidden = false;
        const mergedNode = link.closest("[data-merged-chapter]");
        if (mergedNode)
            mergedNode
                .querySelector("[data-merged-toggle]")
                .setAttribute("aria-expanded", "true");

        if (container.dataset.outlineRendered === "true" && !forceRender) {
            syncActiveSubchapter(chapterId, activePageNumber);
            return;
        }

        container.innerHTML = "";
        container.dataset.outlineRendered = "true";

        if (!outline.length) {
            const empty = document.createElement("div");

            empty.className = "manual-workspace-subchapter-empty";
            empty.textContent = "No PDF contents";
            container.appendChild(empty);
            return;
        }

        buildOutlineTree(outline).forEach(function (node) {
            container.appendChild(createOutlineNode(node, chapterId));
        });

        syncActiveSubchapter(chapterId, activePageNumber);
    }

    /* =================================================
           Active Chapter
        ================================================= */

    workspace
        .querySelectorAll("[data-merged-chapter]")
        .forEach(function (node) {
            const toggle = node.querySelector("[data-merged-toggle]");
            const link = node.querySelector("[data-chapter-id]");
            const container = node.querySelector(
                ".manual-workspace-subchapters",
            );
            const id = link.dataset.chapterId;
            let pending = null;
            toggle.addEventListener("click", async function () {
                const expanded =
                    toggle.getAttribute("aria-expanded") !== "true";
                toggle.setAttribute("aria-expanded", String(expanded));
                container.hidden = !expanded;
                if (!expanded) return;
                try {
                    if (!outlineCache.has(id)) {
                        container.textContent = "Loading contents...";
                        if (!pending)
                            pending = fetch(node.dataset.outlineUrl, {
                                credentials: "same-origin",
                            })
                                .then((response) => {
                                    if (!response.ok)
                                        throw new Error(
                                            "Outline request failed",
                                        );
                                    return response.json();
                                })
                                .finally(() => {
                                    pending = null;
                                });
                        const data = await pending;
                        outlineCache.set(id, data.outline || []);
                    }
                    if (toggle.getAttribute("aria-expanded") === "true")
                        renderChapterOutline(id, true);
                } catch (error) {
                    container.textContent =
                        "Unable to load contents. Reopen to retry.";
                }
            });
        });

    function setActiveChapter(chapterId) {
        if (!chapterId) {
            return;
        }

        let activeLink = null;
        const chapterChanged = String(activeChapterId) !== String(chapterId);

        activeChapterId = String(chapterId);

        chapterLinks.forEach(function (link) {
            const linkChapterId =
                link.dataset.chapterId || getChapterId(link.href);

            const isActive = String(linkChapterId) === String(chapterId);

            link.classList.toggle("is-active", isActive);

            if (isActive) {
                activeLink = link;
            }
        });

        if (!activeLink) {
            return;
        }

        if (viewerChapter) {
            const title = getChapterTitle(activeLink);

            if (title) {
                viewerChapter.textContent = title;
            }
        }

        expandChapterGroupForLink(activeLink);
        renderChapterOutline(chapterId);

        if (chapterChanged) {
            activeLink.scrollIntoView({
                block: "nearest",
                behavior: "auto",
            });
        }
    }

    /* =================================================
    Viewer Information
    ================================================= */

    function updateViewerInfo(data) {
        if (!data) {
            return;
        }

        /* =============================================
        Chapter
        ============================================= */

        if (data.chapterId) {
            setActiveChapter(data.chapterId);
        }

        /* =============================================
        Page
        ============================================= */

        if (Number.isFinite(Number(data.pageNumber))) {
            activePageNumber = Number(data.pageNumber);
            syncActiveSubchapter(data.chapterId, activePageNumber);
        }

        /* =============================================
        Match
        ============================================= */

        if (viewerMatch) {
            const current = Number(data.currentMatchIndex || 0);

            const total = Number(data.matchCount || 0);

            if (total > 0) {
                viewerMatch.textContent = "Match " + current + " / " + total;

                viewerMatch.hidden = false;
            } else {
                viewerMatch.textContent = "";

                viewerMatch.hidden = true;
            }
        }

        /* =============================================
        Parent URL
        ============================================= */

        updateWorkspaceUrl(data.chapterId, data.pageNumber);
    }

    /* =================================================
           Chapter Click
        ================================================= */

    chapterLinks.forEach(function (link) {
        link.addEventListener("click", function (event) {
            if (!frame) {
                return;
            }

            event.preventDefault();

            const viewerUrl = link.getAttribute("href");

            if (!viewerUrl) {
                return;
            }

            // Keep the mobile layout on Contents even when the selected
            // chapter is already loaded and the handler exits early below.
            mobileViewerNav.enableViewer();
            mobileViewerNav.showContents();

            const chapterId = link.dataset.chapterId || getChapterId(viewerUrl);
            const outline = getOutlineContainer(link, chapterId);

            if (
                String(activeChapterId) === String(chapterId) &&
                !outline.hidden
            ) {
                outline.hidden = true;
                outline.dataset.userCollapsed = "true";
                return;
            }

            if (
                String(activeChapterId) === String(chapterId) &&
                outline.dataset.userCollapsed === "true"
            ) {
                delete outline.dataset.userCollapsed;
                renderChapterOutline(chapterId);
                return;
            }

            showFrameLoading();

            setActiveChapter(chapterId);

            /* =============================================
            Update Workspace URL immediately
            ============================================= */

            try {
                const parsedViewerUrl = new URL(
                    viewerUrl,
                    window.location.href,
                );

                const requestedPage = parseInt(
                    parsedViewerUrl.searchParams.get("page") || "1",
                    10,
                );

                activePageNumber = requestedPage;
                updateWorkspaceUrl(chapterId, requestedPage);
                syncActiveSubchapter(chapterId, requestedPage);
            } catch (error) {
                activePageNumber = 1;
                updateWorkspaceUrl(chapterId, 1);
            }

            if (mergedViewerReady) {
                goToOutlinePage(
                    chapterId,
                    activePageNumber || 1,
                    false,
                );
            } else {
                mobileViewerNav.setSearchController(null);
                frame.src = viewerUrl;
            }

            // Keep the contents navigator visible after a chapter selection.
            // The user can switch to Viewer when they are ready to read the PDF.
            mobileViewerNav.enableViewer();
            mobileViewerNav.showContents();
        });
    });

    /* =================================================
           iframe Load Fallback
        ================================================= */

    if (frame) {
        frame.addEventListener("load", function () {
            syncViewerMenu(
                workspace.hasAttribute("data-mobile-viewer-menu-open"),
            );
            syncViewerSearch();
            /*
             * iframe HTML 자체가 로드된 상태.
             *
             * PDF.js 렌더 완료 상태는
             * postMessage가 알려준다.
             */

            // The embedded viewer has its own PDF loading state. Remove the
            // workspace cover once the iframe document (including a 404/500
            // response) is visible so an error page can never be hidden by an
            // endless outer spinner.
            hideFrameLoading();

            try {
                const viewerUrl = frame.contentWindow.location.href;

                const chapterId = getChapterId(viewerUrl);

                if (chapterId) {
                    setActiveChapter(chapterId);
                }
            } catch (error) {
                /*
                 * postMessage를
                 * primary sync로 사용.
                 */
            }
        });
    }

    /* =================================================
           PDF Viewer → Workspace
        ================================================= */

    window.addEventListener("message", function (event) {
        /* -----------------------------------------
                   Security
                ----------------------------------------- */

        if (event.origin !== window.location.origin) {
            return;
        }

        if (!frame || event.source !== frame.contentWindow) {
            return;
        }

        const data = event.data || {};

        if (data.source !== "manual-pdf-viewer") {
            return;
        }

        if (data.type === "page-change") {
            mergedViewerReady = Boolean(data.merged);
            syncViewerSearch();
        }
        if (data.type === "load-error") mergedViewerReady = false;

        if (data.type === "viewer-ready") {
            syncViewerMenu(
                workspace.hasAttribute("data-mobile-viewer-menu-open"),
            );
            syncViewerSearch();
            hideFrameLoading();
            return;
        }

        if (data.type === "load-error" || data.type === "render-error") {
            hideFrameLoading();
            return;
        }

        if (data.type === "outline-ready") {
            const outline = Array.isArray(data.outline) ? data.outline : [];

            outlineCache.set(String(data.chapterId), outline);
            if (
                data.merged &&
                String(data.chapterId) !== String(activeChapterId)
            )
                return;
            renderChapterOutline(data.chapterId, true);
            syncActiveSubchapter(data.chapterId, data.pageNumber);
            return;
        }

        /* -----------------------------------------
                   Page rendered
                ----------------------------------------- */

        if (data.type === "page-change") {
            hideFrameLoading();

            updateViewerInfo(data);

            return;
        }

        /* -----------------------------------------
        Match changed
        ----------------------------------------- */

        if (data.type === "match-change") {
            hideFrameLoading();

            updateViewerInfo(data);

            return;
        }

        if (data.type === "navigation-start") {
            showFrameLoading();

            if (data.targetChapterId) {
                setActiveChapter(data.targetChapterId);
            }

            if (data.targetChapterId) {
                updateWorkspaceUrl(
                    data.targetChapterId,
                    data.targetPageNumber || 1,
                );
            }

            return;
        }
    });

    /* =================================================
           Initial Chapter
        ================================================= */

    if (frame) {
        // A preloaded iframe can be ready before the workspace registers its listeners.
        syncViewerSearch();
        window.addEventListener("pageshow", syncViewerSearch);
        const initialChapterId = getChapterId(frame.getAttribute("src"));

        if (initialChapterId) {
            setActiveChapter(initialChapterId);
        }
    }
});
