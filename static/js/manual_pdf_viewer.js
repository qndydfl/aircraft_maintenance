const config = window.PDF_VIEWER_CONFIG || {};

// Bind this control before PDF/search initialization. A chapter opened from
// search can take a different initialization path, but Page Tools must always
// remain available independently of that path.
document.addEventListener("click", function (event) {
    const button = event.target.closest("#toggle-page-tools");
    if (!button) return;

    const page = document.querySelector(".viewer-page");
    if (!page) return;

    event.preventDefault();
    const isOpen = page.toggleAttribute("data-page-tools-open");
    const toolbar = document.getElementById("viewer-toolbar-center");
    const pageControl = document.querySelector(
        ".viewer-commandbar-page-tools-group .viewer-page-control",
    );
    if (toolbar) {
        toolbar.style.setProperty("display", isOpen ? "flex" : "none", "important");
    }
    if (pageControl) {
        pageControl.style.setProperty(
            "display",
            isOpen && !page.hasAttribute("data-page-navigation")
                ? "inline-flex"
                : "none",
            "important",
        );
    }
    button.setAttribute("aria-expanded", String(isOpen));
    button.setAttribute("aria-pressed", String(isOpen));
    button.textContent = isOpen ? "Hide Tools" : "Page Tools";
});

const matchingPages = Array.isArray(config.matchingPages)
    ? config.matchingPages
    : [];
const matchItems = Array.isArray(config.matchItems) ? config.matchItems : [];

const embedded = Boolean(config.embedded);
const viewerMobileQuery = window.getViewerMobileQuery();

// A ZIP viewer's iframe can be narrower than its tablet even in landscape.
const viewerDeviceWindow = embedded && window.frameElement?.id === "chapter-viewer-frame"
    ? window.parent
    : window;
const viewerTabletQuery = viewerDeviceWindow.matchMedia(
    "(min-width: 40rem) and (max-width: 80rem) and (min-height: 32rem) and (pointer: coarse)",
);
function syncTabletToolbar() {
    document.documentElement.classList.toggle("viewer-tablet-toolbar", viewerTabletQuery.matches);
}
syncTabletToolbar();
window.addEventListener("resize", syncTabletToolbar);
window.addEventListener("pageshow", syncTabletToolbar);

const chapterId = config.chapterId || null;
const mergedChapters = config.mergedChapters || [];

function mergedChapterAt(page) {
    return mergedChapters.find(
        (item) => page >= item.start && page < item.start + item.count,
    );
}

const mergedOutlineCache = new Map();

function getMergedOutline(item) {
    if (!item) return Promise.resolve([]);
    if (!mergedOutlineCache.has(item.chapterId)) {
        const request = fetch(item.outlineUrl, { credentials: "same-origin" })
            .then((response) => {
                if (!response.ok)
                    throw new Error("Cannot load chapter outline");
                return response.json();
            })
            .then((data) => data.outline || [])
            .catch((error) => {
                mergedOutlineCache.delete(item.chapterId);
                throw error;
            });
        mergedOutlineCache.set(item.chapterId, request);
    }
    return mergedOutlineCache.get(item.chapterId);
}

let workspaceOutlineChapter = null;
function updateMergedWorkspaceOutline(page) {
    const item = mergedChapterAt(page);
    if (!embedded || !item || workspaceOutlineChapter === item.chapterId)
        return;
    workspaceOutlineChapter = item.chapterId;
    getMergedOutline(item)
        .then((outline) => {
            postWorkspaceMessage("outline-ready", {
                merged: true,
                chapterId: item.chapterId,
                pageNumber: page - item.start + 1,
                outline,
            });
        })
        .catch((error) => {
            workspaceOutlineChapter = null;
            console.warn(error);
        });
}

function loadMergedOutline() {
    outlineContainer.replaceChildren();
    if (embedded) {
        updateMergedWorkspaceOutline(currentPage);
        return;
    }
    mergedChapters.forEach((item) => {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        const children = document.createElement("div");
        summary.className = "outline-row";
        summary.textContent = item.title;
        details.append(summary, children);
        outlineContainer.append(details);
        let loaded = false;
        details.addEventListener("toggle", () => {
            if (!details.open || loaded) return;
            loaded = true;
            goToPage(item.start);
            getMergedOutline(item)
                .then((outline) => {
                    const roots = [];
                    const stack = [];
                    outline.forEach((entry) => {
                        const node = {
                            title: entry.title,
                            dest: [item.start + entry.pageNumber - 2],
                            items: [],
                        };
                        while (
                            stack.length &&
                            stack[stack.length - 1].depth >= entry.depth
                        )
                            stack.pop();
                        if (stack.length)
                            stack[stack.length - 1].node.items.push(node);
                        else roots.push(node);
                        stack.push({ depth: entry.depth, node });
                    });
                    const pending = [];
                    children.replaceChildren(
                        createOutlineTree(roots, 0, pending),
                    );
                    Promise.allSettled(pending).then(() => {
                        outlinePageEntries.sort(
                            (a, b) =>
                                a.pageNumber - b.pageNumber ||
                                a.order - b.order,
                        );
                        syncOutlineToPage(currentPage);
                    });
                })
                .catch((error) => {
                    loaded = false;
                    children.textContent =
                        "Unable to load contents. Reopen to retry.";
                    console.warn(error);
                });
        });
    });
}

const viewMode = config.viewMode || "single";

const pdfUrl = config.pdfUrl;
const fallbackPdfUrl = config.fallbackPdfUrl || "";
const initialPage = config.initialPage || 1;
const searchQuery = config.searchQuery || "";
const viewerType = config.viewerType || "file";
const initialServerMatchIndex = Number.isFinite(config.currentMatchIndex)
    ? config.currentMatchIndex
    : parseInt(config.currentMatchIndex || "0", 10);
const serverMatchTotal = Number.isFinite(config.matchCount)
    ? config.matchCount
    : parseInt(config.matchCount || matchingPages.length || "0", 10);

pdfjsLib.GlobalWorkerOptions.workerSrc = config.workerSrc;

let pdfDoc = null;
let currentPage = initialPage || 1;
let pageRendering = false;
let pagePending = null;

const canvas = document.getElementById("pdf-canvas");
const ctx = canvas.getContext("2d");
const pageNumberInput = document.getElementById("page-number");
const pageCountSpan = document.getElementById("page-count");
const textLayer = document.getElementById("text-layer");
const outlineContainer = document.getElementById("outline-container");
const pdfContainer = document.querySelector(".pdf-viewer-scroll");
const zoomLevelSpan = document.getElementById("zoom-level");
const zoomInBtn = document.getElementById("zoom-in");
const zoomOutBtn = document.getElementById("zoom-out");
const fitWidthBtn = document.getElementById("fit-width");
const fitPageBtn = document.getElementById("fit-page");
const focusViewerBtn = document.getElementById("focus-viewer");
const focusExitBtn = document.getElementById("focus-exit");
const outlinePanel = document.getElementById("outline-panel");
const toggleOutlineBtn = document.getElementById("toggle-outline");
const viewerPage = document.querySelector(".viewer-page");
let mobileViewerNav;
const manualPdfLayout = document.getElementById("manual-pdf-layout");
const outlineResizer = document.getElementById("outline-resizer");
const singlePageViewer = document.getElementById("single-page-viewer");
const multiPageViewer = document.getElementById("multi-page-viewer");
const viewerLoading = document.getElementById("viewer-loading");
const viewerSearchInputs = document.querySelectorAll("[data-viewer-search-input]");
const viewerSearchButtons = document.querySelectorAll(
    "[data-viewer-search-submit]",
);
const viewerClearQueryButtons = document.querySelectorAll(
    "[data-viewer-clear-query]",
);
const viewerSearchPrevButtons = document.querySelectorAll(
    "[data-viewer-search-prev]",
);
const viewerSearchNextButtons = document.querySelectorAll(
    "[data-viewer-search-next]",
);
const viewerSearchCounts = document.querySelectorAll(
    "[data-viewer-search-count]",
);
const viewerSearchControls = document.querySelectorAll(
    "[data-viewer-search-matches]",
);
const viewerSearchFeedbacks = document.querySelectorAll(
    "[data-viewer-search-feedback]",
);
const viewerNoMatchFeedback = document.querySelector(
    "[data-viewer-no-match-feedback]",
);
const viewerBackLink = document.getElementById("viewer-back-link");
const viewerMatchLinks = document.querySelectorAll("[data-viewer-match-link]");
const serverMatchCount = document.getElementById("server-match-count");

const viewerServerMatchControls = document.querySelector(
    ".viewer-server-match-controls",
);
const viewerServerPrevLink = viewerServerMatchControls?.querySelector(
    "[data-viewer-match-direction='prev']",
);
const viewerServerNextLink = viewerServerMatchControls?.querySelector(
    "[data-viewer-match-direction='next']",
);

const outlineStorageKey = "manualPdfOutlineHiddenV3";
const OUTLINE_WIDTH_KEY = "manualPdfOutlineWidthV1";
const VIEWER_FOCUS_KEY = "manualPdfFocusModeV1";

let viewerSearchQuery = searchQuery || "";
// Matches from the search page are marked in the contents without re-searching.
let viewerSearchMatches = searchQuery
    ? matchingPages
        .map(Number)
        .filter(function (pageNumber) {
            return pageNumber > 0;
        })
        .sort(function (a, b) {
            return a - b;
        })
    : [];
let viewerSearchIndex = viewerSearchMatches.length
    ? Math.max(0, viewerSearchMatches.indexOf(initialPage))
    : -1;
let viewerSearchRequest = 0;
let pendingViewerSearch = null;
let viewerPdfLoadFailed = false;
const viewerSearchResults = document.getElementById("viewer-search-results");

function getViewerSearchInputValue() {
    const activeInput = Array.from(viewerSearchInputs).find(function (input) {
        return input === document.activeElement;
    });

    return (activeInput || viewerSearchInputs[0])?.value || "";
}

function setViewerSearchInputValue(value) {
    viewerSearchInputs.forEach(function (input) {
        input.value = value;
    });
}

function setViewerSearchCount(value) {
    viewerSearchCounts.forEach(function (count) {
        count.textContent = value;
    });
}

function formatViewerMatchPosition(index, total, pageNumber) {
    if (!Number.isFinite(index) || !Number.isFinite(total) || total < 1) {
        return "0 / 0";
    }

    return index + " / " + total;
}

let serverMatchIndex = Number.isFinite(initialServerMatchIndex)
    ? initialServerMatchIndex
    : 0;
let isFocusMode = sessionStorage.getItem(VIEWER_FOCUS_KEY) === "true";

/* =========================================================
   Chapter Workspace Communication
========================================================= */

function postWorkspaceMessage(type, extraData) {
    if (!embedded || window.parent === window) {
        return;
    }

    const payload = {
        source: "manual-pdf-viewer",
        type: type,

        chapterId: chapterId,

        pageNumber:
            typeof currentPage !== "undefined" ? currentPage : initialPage,

        currentMatchIndex:
            typeof serverMatchIndex !== "undefined"
                ? serverMatchIndex
                : initialServerMatchIndex,

        matchCount: serverMatchTotal || 0,
    };

    if (extraData && typeof extraData === "object") {
        Object.assign(payload, extraData);
    }

    if (mergedChapters.length && type !== "outline-ready") {
        const item = mergedChapterAt(payload.pageNumber);
        if (item) {
            payload.chapterId = item.chapterId;
            payload.pageNumber -= item.start - 1;
        }
        payload.merged = true;
    }

    window.parent.postMessage(payload, window.location.origin);
}

const mobilePdfSearch = window.initMobilePdfSearch?.(viewerPage) || null;
window.initMobilePdfResults?.(viewerPage);
if (embedded) window.mobilePdfSearch = mobilePdfSearch;
postWorkspaceMessage("viewer-ready");

window.addEventListener("message", function (event) {
    if (
        !embedded ||
        event.origin !== window.location.origin ||
        event.source !== window.parent
    ) {
        return;
    }

    const data = event.data || {};

    if (data.source !== "manual-chapter-workspace") return;

    if (data.type === "viewer-menu" && typeof data.open === "boolean") {
        viewerPage.toggleAttribute("data-mobile-viewer-menu-open", data.open);
        return;
    }

    if (data.type !== "go-to-page") return;

    let pageNumber = parseInt(data.pageNumber, 10);
    if (mergedChapters.length) {
        const target = mergedChapters.find(
            (item) => String(item.chapterId) === String(data.chapterId),
        );
        if (!target || pageNumber < 1 || pageNumber > target.count) return;
        pageNumber += target.start - 1;
    }

    if (
        !pdfDoc ||
        !Number.isFinite(pageNumber) ||
        pageNumber < 1 ||
        pageNumber > pdfDoc.numPages
    ) {
        return;
    }

    goToPage(pageNumber, { silent: true });
});

let scale = 1.0;
let scaleMode = isMobileViewport() ? "width" : "page";
let renderRequestId = 0;
let skipRenderLoadingOnce = false;
const MIN_SCALE = 0.5;
const MAX_SCALE = 6;
const pdfPageCache = new Map();
const textContentCache = new Map();
const prefetchingPages = new Set();
let outlinePageEntries = [];
let outlineWorkspaceEntries = [];
let outlineEntryOrder = 0;
let activeOutlineRow = null;

function setScaleMode(mode) {
    scaleMode = mode;
    pdfContainer.classList.toggle("viewer-scale-width", mode === "width");
    pdfContainer.classList.toggle("viewer-scale-page", mode === "page");
    pdfContainer.classList.toggle("viewer-scale-custom", mode === "custom");
}

setScaleMode(scaleMode);

function isMobileViewport() {
    return viewerMobileQuery.matches;
}

function parseViewerSearchQuery(query) {
    if (!query) {
        return {
            value: "",
            mode: "exact",
            words: [],
            regex: null,
        };
    }

    const trimmed = query.trim().toLowerCase();
    const tokenChars = "0-9a-z가-힣";
    const maintenanceMessageMatch = trimmed.match(
        /^maintenance\s+messages?\s*[:：]\s*(\d{2}-\d{3,5})$/i,
    );

    if (maintenanceMessageMatch) {
        const messageNumber = escapeRegExp(maintenanceMessageMatch[1]);
        const regexText =
            "(^|[^0-9a-z가-힣])maintenance\\s+messages?\\s*[:：]\\s*" +
            "(?:\\d{2}-\\d{3,5}\\s*,\\s*)*" +
            messageNumber +
            "(?![0-9a-z가-힣])";

        return {
            value: trimmed,
            mode: "exact",
            words: [maintenanceMessageMatch[1]],
            regex: new RegExp(regexText, "i"),
        };
    }

    function splitQueryTokens(value) {
        return value
            .split(/\s+/)
            .map(function (word) {
                return word.trim();
            })
            .filter(Boolean);
    }

    if (trimmed.includes("*")) {
        const literalParts = trimmed
            .split("*")
            .map(function (part) {
                return splitQueryTokens(part)
                    .map(function (word) {
                        return escapeRegExp(word);
                    })
                    .join("\\s+");
            })
            .filter(Boolean);
        const words = trimmed
            .split(/[\s*]+/)
            .map(function (word) {
                return word.trim();
            })
            .filter(Boolean);

        if (!literalParts.length) {
            return {
                value: "",
                mode: "exact",
                words: [],
                regex: null,
            };
        }

        let regexText = literalParts.join("[\\s\\S]{0,240}?");

        if (trimmed.startsWith("*")) {
            regexText = "\\S*?" + regexText;
        } else {
            regexText = "(?<![" + tokenChars + "])" + regexText;
        }

        if (trimmed.endsWith("*")) {
            regexText += "\\S*?";
        } else {
            regexText += "(?![" + tokenChars + "])";
        }

        return {
            value: trimmed,
            mode: "wildcard",
            words: words,
            regex: new RegExp(regexText, "i"),
        };
    }

    const exactWords = splitQueryTokens(trimmed);

    const exactRegexText = exactWords
        .map(function (word) {
            return (
                "(?<![0-9a-z가-힣])" + escapeRegExp(word) + "(?![0-9a-z가-힣])"
            );
        })
        .join("\\s+");

    return {
        value: trimmed,
        mode: "exact",
        words: exactWords,
        regex: exactRegexText ? new RegExp(exactRegexText, "i") : null,
    };
}

let parsedSearch = parseViewerSearchQuery(searchQuery);

function showViewerLoading(message) {
    if (!viewerLoading) {
        return;
    }

    const title = viewerLoading.querySelector(".viewer-loading-title");

    if (title && message) {
        title.textContent = message;
    }

    viewerLoading.classList.remove("d-none", "viewer-loading-error");
}

function hideViewerLoading() {
    if (!viewerLoading) {
        return;
    }

    viewerLoading.classList.add("d-none");
}

function showViewerError(message) {
    if (!viewerLoading) {
        return;
    }

    const title = viewerLoading.querySelector(".viewer-loading-title");

    if (title) {
        title.textContent = message || "PDF를 불러오지 못했습니다.";
    }

    viewerLoading.classList.remove("d-none");
    viewerLoading.classList.add("viewer-loading-error");
}

if (viewerBackLink) {
    const fallbackUrl =
        viewerBackLink.dataset.fallbackUrl || viewerBackLink.href;

    viewerBackLink.addEventListener("click", function (event) {
        event.preventDefault();
        const globalLoading = document.getElementById("global-loading");

        if (globalLoading) {
            globalLoading.classList.add("d-none");
        }

        const hasSameSiteReferrer =
            document.referrer &&
            new URL(document.referrer).origin === window.location.origin;

        if (window.history.length > 1 && hasSameSiteReferrer) {
            window.history.back();
            return;
        }

        window.location.href = fallbackUrl || "/";
    });
}

viewerMatchLinks.forEach(function (link) {
    link.addEventListener("click", function (event) {
        const href = link.getAttribute("href");

        if (!href) {
            return;
        }

        const targetUrl = new URL(href, window.location.href);

        const isSameViewer = targetUrl.pathname === window.location.pathname;

        const direction = link.dataset.viewerMatchDirection;

        event.preventDefault();

        const globalLoading = document.getElementById("global-loading");

        if (globalLoading) {
            globalLoading.classList.add("d-none");
        }

        /* A new search inside an embedded chapter owns its own match list.
           Do not fall back to the chapter-list results that opened the viewer. */
        if (
            embedded &&
            viewerPage?.hasAttribute("data-client-search-active") &&
            viewerSearchMatches.length
        ) {
            goToSearchMatch(
                direction === "prev"
                    ? viewerSearchIndex - 1
                    : viewerSearchIndex + 1,
            );
            return;
        }

        /* =================================================
           Package Match Navigation
        ================================================= */

        if (matchItems.length && serverMatchIndex > 0 && direction) {
            let nextServerIndex =
                direction === "prev" ? serverMatchIndex - 2 : serverMatchIndex;

            if (nextServerIndex < 0) {
                nextServerIndex = matchItems.length - 1;
            } else if (nextServerIndex >= matchItems.length) {
                nextServerIndex = 0;
            }

            const nextItem = matchItems[nextServerIndex];

            if (mergedChapters.length && nextItem) {
                serverMatchIndex = nextServerIndex + 1;
                if (serverMatchCount)
                    serverMatchCount.textContent = formatViewerMatchPosition(
                        serverMatchIndex,
                        serverMatchTotal,
                        nextItem.pageNumber,
                    );
                goToPage(nextItem.pageNumber, { silent: true });
                return;
            }

            if (nextItem && nextItem.viewerUrl) {
                const nextUrl = new URL(
                    nextItem.viewerUrl,
                    window.location.href,
                );

                const nextPage = parseInt(
                    nextUrl.searchParams.get("page") ||
                        nextItem.pageNumber ||
                        "",
                    10,
                );

                /* -----------------------------------------
                Same Chapter
                ----------------------------------------- */

                if (
                    nextUrl.pathname === window.location.pathname &&
                    Number.isFinite(nextPage)
                ) {
                    window.history.replaceState({}, "", nextUrl.href);

                    updateServerMatchCountByDirection(direction);

                    postWorkspaceMessage("match-change", {
                        pageNumber: nextPage,

                        currentMatchIndex: serverMatchIndex,

                        matchCount: serverMatchTotal,
                    });

                    goToPage(nextPage, {
                        silent: true,
                    });

                    return;
                }

                /* -----------------------------------------
                Different Chapter
                ----------------------------------------- */

                postWorkspaceMessage("navigation-start", {
                    targetChapterId: nextItem.chapterId || null,

                    targetPageNumber: Number.isFinite(nextPage)
                        ? nextPage
                        : null,
                });

                showViewerLoading("검색 결과 페이지를 불러오는 중…");

                window.location.replace(nextUrl.href);

                return;
            }
        }

        /* =================================================
        Current PDF Match Navigation
        ================================================= */

        const currentMatchPageIndex = getCurrentMatchingPageIndex();

        const canUseLocalMatchNavigation =
            isSameViewer &&
            direction &&
            matchingPages.length > 0 &&
            currentMatchPageIndex !== -1 &&
            (!serverMatchTotal || serverMatchTotal === matchingPages.length);

        if (canUseLocalMatchNavigation) {
            goToRelativeMatch(direction);

            return;
        }

        /* =================================================
        Server Navigation
        ================================================= */

        postWorkspaceMessage("navigation-start");

        showViewerLoading("검색 결과 페이지를 불러오는 중…");

        window.location.replace(targetUrl.href);
    });
});

function getCurrentMatchingPageIndex() {
    if (!matchingPages.length) {
        return -1;
    }

    let index = matchingPages.indexOf(currentPage);

    if (index !== -1) {
        return index;
    }

    for (let i = 0; i < matchingPages.length; i += 1) {
        if (matchingPages[i] >= currentPage) {
            return i;
        }
    }

    return matchingPages.length - 1;
}

function updateServerMatchCountByDirection(direction) {
    if (!serverMatchCount || !serverMatchTotal || serverMatchIndex <= 0) {
        return;
    }

    if (direction === "prev") {
        serverMatchIndex -= 1;
    } else if (direction === "next") {
        serverMatchIndex += 1;
    }

    if (serverMatchIndex < 1) {
        serverMatchIndex = serverMatchTotal;
    } else if (serverMatchIndex > serverMatchTotal) {
        serverMatchIndex = 1;
    }

    serverMatchCount.textContent = formatViewerMatchPosition(
        serverMatchIndex,
        serverMatchTotal,
        matchingPages[serverMatchIndex - 1],
    );
}

function goToRelativeMatch(direction) {
    const currentIndex = getCurrentMatchingPageIndex();

    if (currentIndex === -1) {
        return;
    }

    let nextIndex = direction === "prev" ? currentIndex - 1 : currentIndex + 1;

    if (nextIndex < 0) {
        nextIndex = matchingPages.length - 1;
    } else if (nextIndex >= matchingPages.length) {
        nextIndex = 0;
    }

    const pageNumber = matchingPages[nextIndex];

    const url = new URL(window.location.href);

    url.searchParams.set("page", pageNumber);

    window.history.replaceState({}, "", url.href);

    updateServerMatchCountByDirection(direction);

    postWorkspaceMessage("match-change", {
        pageNumber: pageNumber,

        currentMatchIndex: serverMatchIndex,

        matchCount: serverMatchTotal,
    });

    goToPage(pageNumber, {
        silent: true,
    });
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clearTextLayer() {
    if (!textLayer) {
        return;
    }

    textLayer.innerHTML = "";
    textLayer.style.width = "0px";
    textLayer.style.height = "0px";
}

function normalizeText(value) {
    return String(value || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}

function isSearchTokenChar(char) {
    return /[0-9a-z가-힣]/i.test(char || "");
}

function containsExactSearchValue(text, searchValue) {
    if (!text || !searchValue) {
        return false;
    }

    let startIndex = text.indexOf(searchValue);

    while (startIndex !== -1) {
        const before = text[startIndex - 1] || "";
        const after = text[startIndex + searchValue.length] || "";

        if (!isSearchTokenChar(before) && !isSearchTokenChar(after)) {
            return true;
        }

        startIndex = text.indexOf(searchValue, startIndex + 1);
    }

    return false;
}

function containsExactSearchWord(text, searchWord) {
    return containsExactSearchValue(text, searchWord);
}

function containsWildcardSearchWord(text, searchWord) {
    if (!text || !searchWord) {
        return false;
    }

    const regex = new RegExp(
        "(^|[^0-9a-z가-힣])" + escapeRegExp(searchWord) + "[0-9a-z가-힣/_-]*",
        "i",
    );

    return regex.test(text);
}

function isMatchedText(text) {
    if (!parsedSearch.value) {
        return false;
    }

    const normalizedText = normalizeText(text);

    if (parsedSearch.mode === "wildcard") {
        return parsedSearch.regex
            ? parsedSearch.regex.test(normalizedText)
            : false;
    }

    return parsedSearch.regex
        ? parsedSearch.regex.test(normalizedText)
        : containsExactSearchValue(normalizedText, parsedSearch.value);
}

function buildTextItemMatchIndexes(textItems, parsed) {
    if (!parsed || !parsed.regex || !textItems.length) {
        return new Set();
    }

    const ranges = [];
    let pageText = "";

    textItems.forEach(function (item, index) {
        const itemText = normalizeText(item.str || "");

        if (!itemText) {
            return;
        }

        if (pageText) {
            pageText += " ";
        }

        const start = pageText.length;
        pageText += itemText;
        const end = pageText.length;

        ranges.push({
            index: index,
            start: start,
            end: end,
        });
    });

    const matchedIndexes = new Set();
    const regexFlags = parsed.regex.flags.includes("g")
        ? parsed.regex.flags
        : parsed.regex.flags + "g";
    const regex = new RegExp(parsed.regex.source, regexFlags);
    let match;

    while ((match = regex.exec(pageText)) !== null) {
        const matchStart = match.index;
        const matchEnd = match.index + match[0].length;

        ranges.forEach(function (range) {
            if (range.end > matchStart && range.start < matchEnd) {
                matchedIndexes.add(range.index);
            }
        });

        if (match.index === regex.lastIndex) {
            regex.lastIndex += 1;
        }
    }

    return matchedIndexes;
}

function getFitScale(page) {
    const viewport = page.getViewport({ scale: 1 });
    const containerStyle = window.getComputedStyle(pdfContainer);
    const horizontalPadding =
        (parseFloat(containerStyle.paddingLeft) || 0) +
        (parseFloat(containerStyle.paddingRight) || 0);
    const verticalPadding =
        (parseFloat(containerStyle.paddingTop) || 0) +
        (parseFloat(containerStyle.paddingBottom) || 0);
    const roundingAllowance = 2;

    const containerWidth = Math.max(
        pdfContainer.clientWidth - horizontalPadding - roundingAllowance,
        1,
    );

    const containerHeight = Math.max(
        pdfContainer.clientHeight - verticalPadding - roundingAllowance,
        1,
    );

    if (scaleMode === "width") {
        return containerWidth / viewport.width;
    }

    if (scaleMode === "page") {
        return Math.min(
            containerWidth / viewport.width,
            containerHeight / viewport.height,
        );
    }

    return scale;
}

function updateZoomLabel(value) {
    zoomLevelSpan.textContent = Math.round(value * 100) + "%";
}

function applyFocusMode(shouldFocus, options) {
    options = options || {};
    isFocusMode = Boolean(shouldFocus);
    sessionStorage.setItem(VIEWER_FOCUS_KEY, isFocusMode ? "true" : "false");

    if (viewerPage) {
        viewerPage.classList.toggle("viewer-focus-mode", isFocusMode);
    }

    if (focusViewerBtn) {
        focusViewerBtn.textContent = isFocusMode ? "Normal" : "Focus";
        focusViewerBtn.classList.toggle("active", isFocusMode);
    }

    if (isFocusMode && manualPdfLayout) {
        mobileViewerNav?.showViewer();
        manualPdfLayout.classList.add("outline-hidden");
    }

    if (!options.skipRender && pdfDoc && scaleMode !== "custom") {
        requestAnimationFrame(function () {
            queueRenderPage(currentPage);
        });
    }
}

function getPdfPage(pageNumber) {
    if (pdfPageCache.has(pageNumber)) {
        return Promise.resolve(pdfPageCache.get(pageNumber));
    }

    return pdfDoc.getPage(pageNumber).then(function (page) {
        pdfPageCache.set(pageNumber, page);
        return page;
    });
}

function getTextContentForPage(pageNumber, page) {
    if (textContentCache.has(pageNumber)) {
        return Promise.resolve(textContentCache.get(pageNumber));
    }

    const pagePromise = page ? Promise.resolve(page) : getPdfPage(pageNumber);

    return pagePromise.then(function (resolvedPage) {
        return resolvedPage.getTextContent().then(function (textContent) {
            textContentCache.set(pageNumber, textContent);
            return textContent;
        });
    });
}

function getPrefetchMatchPages() {
    const pages = [];
    const seen = new Set();

    function addPage(pageNumber) {
        const parsedPage = parseInt(pageNumber, 10);

        if (
            Number.isFinite(parsedPage) &&
            parsedPage >= 1 &&
            pdfDoc &&
            parsedPage <= pdfDoc.numPages &&
            parsedPage !== currentPage &&
            !seen.has(parsedPage)
        ) {
            seen.add(parsedPage);
            pages.push(parsedPage);
        }
    }

    if (matchItems.length && serverMatchIndex > 0) {
        for (let offset = 1; offset <= 3; offset += 1) {
            addPage(
                matchItems[(serverMatchIndex - 1 + offset) % matchItems.length]
                    .pageNumber,
            );
        }

        addPage(
            matchItems[
                (serverMatchIndex - 2 + matchItems.length) % matchItems.length
            ].pageNumber,
        );
    } else if (matchingPages.length) {
        const currentIndex = getCurrentMatchingPageIndex();

        if (currentIndex !== -1) {
            for (let offset = 1; offset <= 3; offset += 1) {
                addPage(
                    matchingPages[
                        (currentIndex + offset) % matchingPages.length
                    ],
                );
            }

            addPage(
                matchingPages[
                    (currentIndex - 1 + matchingPages.length) %
                        matchingPages.length
                ],
            );
        }
    }

    return pages;
}

function prefetchMatchPages() {
    if (!pdfDoc || !parsedSearch.value) {
        return;
    }

    getPrefetchMatchPages().forEach(function (pageNumber) {
        if (prefetchingPages.has(pageNumber)) {
            return;
        }

        prefetchingPages.add(pageNumber);

        getPdfPage(pageNumber)
            .then(function (page) {
                return getTextContentForPage(pageNumber, page);
            })
            .catch(function () {
                // Prefetch is only a speed boost; normal rendering can still recover.
            })
            .finally(function () {
                prefetchingPages.delete(pageNumber);
            });
    });
}

function renderTextLayer(pageNumber, page, viewport, requestId) {
    if (!textLayer || requestId !== renderRequestId) {
        return;
    }

    textLayer.innerHTML = "";
    textLayer.style.width = viewport.width + "px";
    textLayer.style.height = viewport.height + "px";
    textLayer.style.left = "0";
    textLayer.style.top = "0";

    getTextContentForPage(pageNumber, page).then(function (textContent) {
        if (requestId !== renderRequestId) {
            return;
        }

        const matchedItemIndexes = buildTextItemMatchIndexes(
            textContent.items,
            parsedSearch,
        );

        textContent.items.forEach(function (item, index) {
            const span = document.createElement("span");
            const text = item.str || "";

            span.textContent = text;

            const transform = pdfjsLib.Util.transform(
                viewport.transform,
                item.transform,
            );

            const fontHeight = Math.hypot(transform[2], transform[3]);
            const fontWidthScale =
                Math.hypot(transform[0], transform[1]) /
                Math.max(fontHeight, 1);

            span.style.left = transform[4] + "px";
            span.style.top = transform[5] - fontHeight + "px";
            span.style.fontSize = fontHeight + "px";
            span.style.transform = "scaleX(" + fontWidthScale + ")";

            if (isMatchedText(text) || matchedItemIndexes.has(index)) {
                span.classList.add("highlight-text");
            }

            textLayer.appendChild(span);
        });
    });
}

function renderPage(pageNumber) {
    pageRendering = true;

    const requestId = ++renderRequestId;

    const showRenderLoading = !skipRenderLoadingOnce;

    skipRenderLoadingOnce = false;

    clearTextLayer();

    if (showRenderLoading) {
        showViewerLoading("페이지를 표시하는 중…");
    }

    getPdfPage(pageNumber)
        .then(function (page) {
            if (requestId !== renderRequestId) {
                return;
            }

            const pageScale = getFitScale(page);

            const viewport = page.getViewport({
                scale: pageScale,
            });

            canvas.height = viewport.height;

            canvas.width = viewport.width;

            canvas.style.width = viewport.width + "px";

            canvas.style.height = viewport.height + "px";

            singlePageViewer.style.width = viewport.width + "px";

            singlePageViewer.style.height = viewport.height + "px";

            textLayer.style.width = viewport.width + "px";

            textLayer.style.height = viewport.height + "px";

            const renderTask = page.render({
                canvasContext: ctx,
                viewport: viewport,
            });

            return renderTask.promise.then(function () {
                if (requestId !== renderRequestId) {
                    return;
                }

                renderTextLayer(pageNumber, page, viewport, requestId);

                updateZoomLabel(pageScale);

                hideViewerLoading();

                if (mergedChapters.length && matchItems.length) {
                    const matchIndex = matchItems.findIndex(
                        (item) => item.pageNumber === pageNumber,
                    );
                    if (matchIndex >= 0) {
                        serverMatchIndex = matchIndex + 1;
                        if (serverMatchCount)
                            serverMatchCount.textContent =
                                formatViewerMatchPosition(
                                    serverMatchIndex,
                                    serverMatchTotal,
                                    pageNumber,
                                );
                    }
                }

                prefetchMatchPages();

                pageRendering = false;

                /*
                 * PDF page is now
                 * successfully rendered.
                 *
                 * Notify parent
                 * Chapter Workspace.
                 */

                postWorkspaceMessage("page-change", {
                    pageNumber: pageNumber,

                    currentMatchIndex: serverMatchIndex,

                    matchCount: serverMatchTotal,
                });
                if (mergedChapters.length)
                    updateMergedWorkspaceOutline(pageNumber);

                if (pagePending !== null) {
                    const pendingPage = pagePending;

                    pagePending = null;

                    renderPage(pendingPage);
                }
            });
        })
        .catch(function (error) {
            console.error("PDF Page Render Error:", error);

            showViewerError("PDF 페이지를 표시하지 못했습니다.");

            pageRendering = false;

            postWorkspaceMessage("render-error", {
                pageNumber: pageNumber,
            });
        });

    pageNumberInput.value = pageNumber;
    updateViewerSearchCount();
    updateViewerSearchControlMode();

    const mobilePageCurrent = document.getElementById("mobile-page-current");

    if (mobilePageCurrent) {
        mobilePageCurrent.textContent = pageNumber;
    }
}

function queueRenderPage(pageNumber) {
    if (pageRendering) {
        pagePending = pageNumber;
    } else {
        renderPage(pageNumber);
    }
}

function goToPage(pageNumber, options) {
    options = options || {};

    if (!pdfDoc) {
        return;
    }

    if (pageNumber < 1 || pageNumber > pdfDoc.numPages) {
        return;
    }

    currentPage = pageNumber;
    if (pageNumberInput) {
        pageNumberInput.value = pageNumber;
    }
    updateViewerSearchCount();
    updateViewerSearchControlMode();
    skipRenderLoadingOnce = Boolean(options.silent);
    if (isMobileViewport()) mobileViewerNav?.showViewer();
    syncOutlineToPage(currentPage);

    queueRenderPage(currentPage);
}

function resolveDestination(dest) {
    if (!dest) {
        return Promise.resolve(null);
    }

    if (typeof dest === "string") {
        return pdfDoc.getDestination(dest);
    }

    return Promise.resolve(dest);
}

function goToDestination(dest) {
    if (!dest || !dest.length) {
        return;
    }

    const pageRef = dest[0];

    if (typeof pageRef === "number") {
        goToPage(pageRef + 1);
        return;
    }

    pdfDoc.getPageIndex(pageRef).then(function (pageIndex) {
        goToPage(pageIndex + 1);
    });
}

function getDestinationPageNumber(dest) {
    return resolveDestination(dest).then(function (resolvedDest) {
        if (!resolvedDest || !resolvedDest.length) {
            return null;
        }

        const pageRef = resolvedDest[0];

        if (typeof pageRef === "number") {
            return pageRef + 1;
        }

        return pdfDoc.getPageIndex(pageRef).then(function (pageIndex) {
            return pageIndex + 1;
        });
    });
}

function expandOutlineAncestors(row) {
    let parentList = row.parentElement ? row.parentElement.parentElement : null;

    while (parentList && parentList !== outlineContainer) {
        if (
            parentList.classList &&
            parentList.classList.contains("outline-list") &&
            parentList.classList.contains("outline-children-collapsed")
        ) {
            parentList.classList.remove("outline-children-collapsed");

            const parentItem = parentList.parentElement;
            const parentToggle = parentItem
                ? parentItem.querySelector(
                      ":scope > .outline-row .outline-toggle-btn",
                  )
                : null;

            if (parentToggle) {
                const iconSpan = parentToggle.querySelector(".toggle-icon");

                parentToggle.classList.add("is-open");
                parentToggle.setAttribute("aria-expanded", "true");
                parentToggle.setAttribute("aria-label", "하위 목차 접기");

                if (iconSpan) {
                    iconSpan.innerHTML = "▼";
                }
            }
        }

        parentList = parentList.parentElement;
    }
}

function scrollActiveOutlineIntoView(row) {
    if (
        !outlinePanel ||
        !row ||
        (isMobileViewport()
            ? viewerPage.dataset.mobileViewerPane !== "contents"
            : manualPdfLayout.classList.contains("outline-hidden")) ||
        outlinePanel.getClientRects().length === 0
    ) {
        return;
    }

    const panelRect = outlinePanel.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const isVisible =
        rowRect.top >= panelRect.top && rowRect.bottom <= panelRect.bottom;

    if (isVisible) {
        return;
    }

    outlinePanel.scrollTo({
        top:
            outlinePanel.scrollTop +
            rowRect.top -
            panelRect.top -
            (outlinePanel.clientHeight - rowRect.height) / 2,
        behavior: "smooth",
    });
}

function syncOutlineToPage(pageNumber) {
    if (!outlinePageEntries.length) {
        return;
    }

    let matchingEntry = null;

    for (let index = 0; index < outlinePageEntries.length; index += 1) {
        const entry = outlinePageEntries[index];

        if (entry.pageNumber > pageNumber) {
            break;
        }

        matchingEntry = entry;
    }

    if (!matchingEntry) {
        matchingEntry = outlinePageEntries[0];
    }

    if (activeOutlineRow === matchingEntry.row) {
        scrollActiveOutlineIntoView(activeOutlineRow);
        return;
    }

    if (activeOutlineRow) {
        activeOutlineRow.classList.remove("is-active");
        activeOutlineRow.removeAttribute("aria-current");
    }

    activeOutlineRow = matchingEntry.row;
    activeOutlineRow.classList.add("is-active");
    activeOutlineRow.setAttribute("aria-current", "page");
    expandOutlineAncestors(activeOutlineRow);
    scrollActiveOutlineIntoView(activeOutlineRow);
}

function registerOutlineDestination(item, row, depth) {
    const order = outlineEntryOrder++;
    const workspaceEntry = {
        title: item.title || "Untitled",
        pageNumber: null,
        depth: depth,
        order: order,
    };

    outlineWorkspaceEntries.push(workspaceEntry);

    if (!item.dest) {
        return Promise.resolve();
    }

    return getDestinationPageNumber(item.dest)
        .then(function (pageNumber) {
            if (!pageNumber) {
                return;
            }

            row.dataset.pageNumber = pageNumber;
            workspaceEntry.pageNumber = pageNumber;
            outlinePageEntries.push({
                pageNumber: pageNumber,
                row: row,
                depth: depth,
                order: order,
            });
        })
        .catch(function (error) {
            console.warn("PDF Outline Destination Error:", error);
        });
}

function createOutlineTree(items, depth = 0, destinationPromises = []) {
    const ul = document.createElement("ul");
    ul.className = "outline-list depth-" + depth;

    items.forEach(function (item) {
        const li = document.createElement("li");
        li.className = "outline-item";

        const row = document.createElement("div");
        row.className =
            "outline-row depth-row-" +
            depth +
            " d-flex align-items-center gap-2";

        const hasChildren = item.items && item.items.length > 0;
        let childUl = null;

        destinationPromises.push(registerOutlineDestination(item, row, depth));

        if (hasChildren) {
            const toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = "outline-toggle-btn";
            toggleBtn.setAttribute("aria-expanded", "false");
            toggleBtn.setAttribute("aria-label", "하위 목차 펼치기");
            toggleBtn.innerHTML = '<span class="toggle-icon">▶</span>';

            row.appendChild(toggleBtn);

            toggleBtn.addEventListener("click", function (event) {
                event.preventDefault();
                event.stopPropagation();
                toggleFolder();
            });

            function toggleFolder() {
                const isCollapsed = childUl.classList.contains(
                    "outline-children-collapsed",
                );
                const iconSpan = toggleBtn.querySelector(".toggle-icon");

                if (isCollapsed) {
                    childUl.classList.remove("outline-children-collapsed");
                    toggleBtn.classList.add("is-open");
                    toggleBtn.setAttribute("aria-expanded", "true");
                    toggleBtn.setAttribute("aria-label", "하위 목차 접기");
                    iconSpan.innerHTML = "▼";
                } else {
                    childUl.classList.add("outline-children-collapsed");
                    toggleBtn.classList.remove("is-open");
                    toggleBtn.setAttribute("aria-expanded", "false");
                    toggleBtn.setAttribute("aria-label", "하위 목차 펼치기");
                    iconSpan.innerHTML = "▶";
                }
            }
        } else {
            const docIcon = document.createElement("span");
            docIcon.className = "outline-doc-icon";
            docIcon.innerHTML = "•";
            row.appendChild(docIcon);
        }

        const link = document.createElement("a");
        link.className = "outline-tree-link";
        link.href = "javascript:void(0)";
        const titleSpan = document.createElement("span");
        titleSpan.className = "tree-title";
        titleSpan.textContent = item.title || "Untitled";
        link.appendChild(titleSpan);

        link.addEventListener("click", function (event) {
            event.preventDefault();

            if (activeOutlineRow && activeOutlineRow !== row) {
                activeOutlineRow.classList.remove("is-active");
                activeOutlineRow.removeAttribute("aria-current");
            }

            activeOutlineRow = row;
            row.classList.add("is-active");
            row.setAttribute("aria-current", "page");

            if (row.dataset.matchPage) {
                goToPage(Number(row.dataset.matchPage));
                return;
            }

            resolveDestination(item.dest).then(function (dest) {
                goToDestination(dest);
            });
        });

        row.appendChild(link);
        li.appendChild(row);

        if (hasChildren) {
            childUl = createOutlineTree(
                item.items,
                depth + 1,
                destinationPromises,
            );
            childUl.classList.add("outline-children-collapsed");
            li.appendChild(childUl);
        }

        ul.appendChild(li);
    });

    return ul;
}

function outlineHasChildren(items) {
    return items.some(function (item) {
        return item.items && item.items.length > 0;
    });
}

function extractAtaParts(title) {
    if (!title) {
        return null;
    }

    const cleaned = title.replace(/^\s*(ATA\s*)?/i, "").trim();
    const match = cleaned.match(
        /^(\d{2})(?:[-\.\s]*(\d{2}))?(?:[-\.\s]*(\d{2}))?\b/,
    );

    if (!match) {
        return null;
    }

    const ata = match[1];
    const subAta = match[2] || "";
    const subject = cleaned
        .slice(match[0].length)
        .replace(/^[-: ]+/, "")
        .trim();

    return {
        ata: ata,
        subAta: subAta,
        subject: subject,
    };
}

function buildAtaOutline(items) {
    if (!items || items.length === 0) {
        return items;
    }

    if (outlineHasChildren(items)) {
        return items;
    }

    const groupMap = new Map();
    const unknownGroup = { title: "Other", items: [] };

    function ensureAtaGroup(ata) {
        if (!groupMap.has(ata)) {
            groupMap.set(ata, { title: "ATA " + ata, items: [] });
        }

        return groupMap.get(ata);
    }

    function ensureSubGroup(parent, ata, subAta) {
        const key = ata + "-" + subAta;
        let existing = parent.items.find(function (item) {
            return item.__key === key;
        });

        if (!existing) {
            existing = {
                title: "ATA " + key,
                items: [],
                __key: key,
            };
            parent.items.push(existing);
        }

        return existing;
    }

    items.forEach(function (item) {
        const title = item.title || "";
        const parts = extractAtaParts(title);

        if (!parts) {
            unknownGroup.items.push(item);
            return;
        }

        const ataGroup = ensureAtaGroup(parts.ata);
        const subjectTitle = parts.subject || title;

        if (parts.subAta) {
            const subGroup = ensureSubGroup(ataGroup, parts.ata, parts.subAta);
            subGroup.items.push({
                title: subjectTitle,
                dest: item.dest,
                items: item.items || [],
            });
        } else {
            ataGroup.items.push({
                title: subjectTitle,
                dest: item.dest,
                items: item.items || [],
            });
        }
    });

    const ordered = Array.from(groupMap.entries())
        .sort(function (a, b) {
            return parseInt(a[0], 10) - parseInt(b[0], 10);
        })
        .map(function (entry) {
            return entry[1];
        });

    if (unknownGroup.items.length > 0) {
        ordered.push(unknownGroup);
    }

    return ordered;
}

function loadOutline() {
    if (mergedChapters.length) {
        loadMergedOutline();
        return;
    }
    outlineContainer.innerHTML =
        '<div class="outline-empty">Loading contents...</div>';

    if (!pdfDoc) {
        outlineContainer.innerHTML =
            '<div class="outline-empty">PDF가 아직 로드되지 않았습니다.</div>';
        return;
    }

    pdfDoc
        .getOutline()
        .then(function (outline) {
            outlineContainer.innerHTML = "";

            if (!outline || outline.length === 0) {
                outlineContainer.innerHTML =
                    '<div class="outline-empty">이 PDF에는 Bookmark / Contents 정보가 없습니다.</div>';
                postWorkspaceMessage("outline-ready", { outline: [] });
                return;
            }

            const outlineItems = mergedChapters.length
                ? outline
                : buildAtaOutline(outline);
            const destinationPromises = [];

            outlinePageEntries = [];
            outlineWorkspaceEntries = [];
            outlineEntryOrder = 0;
            activeOutlineRow = null;
            outlineContainer.appendChild(
                createOutlineTree(outlineItems, 0, destinationPromises),
            );

            Promise.allSettled(destinationPromises).then(function () {
                outlinePageEntries.sort(function (a, b) {
                    return a.pageNumber - b.pageNumber || a.order - b.order;
                });
                syncOutlineToPage(currentPage);
                renderViewerSearchResults();
                postWorkspaceMessage("outline-ready", {
                    outline: outlineWorkspaceEntries
                        .slice()
                        .sort(function (a, b) {
                            return a.order - b.order;
                        })
                        .map(function (entry) {
                            return {
                                title: entry.title,
                                pageNumber: entry.pageNumber,
                                depth: entry.depth,
                            };
                        }),
                });
            });
        })
        .catch(function (error) {
            console.error("PDF Outline Load Error:", error);

            outlineContainer.innerHTML =
                '<div class="outline-empty">Bookmark 정보를 불러오지 못했습니다.</div>';
            postWorkspaceMessage("outline-ready", { outline: [] });
        });
}

pageNumberInput.addEventListener("change", function () {
    goToPage(parseInt(this.value, 10));
});

zoomInBtn.addEventListener("click", function () {
    setScaleMode("custom");
    scale = Math.min(scale + 0.1, MAX_SCALE);
    queueRenderPage(currentPage);
});

zoomOutBtn.addEventListener("click", function () {
    setScaleMode("custom");
    scale = Math.max(scale - 0.1, MIN_SCALE);
    queueRenderPage(currentPage);
});

fitWidthBtn.addEventListener("click", function () {
    setScaleMode("width");

    requestAnimationFrame(function () {
        queueRenderPage(currentPage);
    });
});

fitPageBtn.addEventListener("click", function () {
    setScaleMode("page");

    requestAnimationFrame(function () {
        queueRenderPage(currentPage);
    });
});

if (focusViewerBtn) {
    focusViewerBtn.addEventListener("click", function () {
        const nextFocusMode = !isFocusMode;
        applyFocusMode(nextFocusMode);
    });
}

if (focusExitBtn) {
    focusExitBtn.addEventListener("click", function () {
        applyFocusMode(false);
    });
}

document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !event.defaultPrevented && isFocusMode) {
        applyFocusMode(false);
    }
});

function rerenderOnResize() {
    if (!pdfDoc) {
        return;
    }

    if (isMobileViewport() && scaleMode === "page") {
        setScaleMode("width");
    }

    if (scaleMode !== "custom") {
        queueRenderPage(currentPage);
    }
}

if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", rerenderOnResize);
}

window.addEventListener("resize", rerenderOnResize);

(function initOutlineResizer() {
    if (!outlineResizer || !outlinePanel || !manualPdfLayout) {
        return;
    }

    const savedWidth = localStorage.getItem(OUTLINE_WIDTH_KEY);

    if (savedWidth && !isMobileViewport()) {
        outlinePanel.style.width = savedWidth + "px";
        outlinePanel.style.flexBasis = savedWidth + "px";
    }

    let dragging = false;
    let activePointerId = null;
    let resizeRenderTimer = null;

    outlineResizer.addEventListener("pointerdown", function (event) {
        if (
            event.target.closest("#outline-collapse-toggle") ||
            manualPdfLayout.classList.contains("outline-hidden")
        ) {
            return;
        }

        event.preventDefault();

        dragging = true;
        activePointerId = event.pointerId;

        outlineResizer.setPointerCapture(event.pointerId);
        outlineResizer.classList.add("is-dragging");

        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
    });

    outlineResizer.addEventListener("pointermove", function (event) {
        if (!dragging || event.pointerId !== activePointerId) {
            return;
        }

        event.preventDefault();

        // The desktop workspace gives .manual-pdf-layout display: contents.
        const viewerRect = viewerPage.getBoundingClientRect();
        let newWidth = event.clientX - viewerRect.left;

        const minWidth = window.innerWidth <= 991 ? 170 : 220;
        const maxWidth =
            window.innerWidth <= 991
                ? window.innerWidth * 0.82
                : window.innerWidth * 0.6;

        newWidth = Math.max(minWidth, Math.min(newWidth, maxWidth));

        outlinePanel.style.width = newWidth + "px";
        outlinePanel.style.flexBasis = newWidth + "px";

        if (resizeRenderTimer) {
            clearTimeout(resizeRenderTimer);
        }

        resizeRenderTimer = setTimeout(function () {
            if (scaleMode !== "custom") {
                queueRenderPage(currentPage);
            }
        }, 80);
    });

    outlineResizer.addEventListener("pointerup", function (event) {
        if (!dragging || event.pointerId !== activePointerId) {
            return;
        }

        dragging = false;
        activePointerId = null;

        outlineResizer.releasePointerCapture(event.pointerId);
        outlineResizer.classList.remove("is-dragging");

        document.body.style.cursor = "";
        document.body.style.userSelect = "";

        localStorage.setItem(
            OUTLINE_WIDTH_KEY,
            Math.round(outlinePanel.getBoundingClientRect().width),
        );

        if (scaleMode !== "custom") {
            queueRenderPage(currentPage);
        }
    });

    outlineResizer.addEventListener("pointercancel", function () {
        dragging = false;
        activePointerId = null;

        outlineResizer.classList.remove("is-dragging");

        document.body.style.cursor = "";
        document.body.style.userSelect = "";
    });
})();

function applyOutlineState() {
    const storedValue = sessionStorage.getItem(outlineStorageKey);

    let isHidden;

    if (!isMobileViewport() && searchQuery) {
        isHidden = false;
        sessionStorage.setItem(outlineStorageKey, "false");
    } else if (storedValue === null) {
        isHidden = embedded;
    } else {
        isHidden = storedValue === "true";
    }

    if (isHidden) {
        manualPdfLayout.classList.add("outline-hidden");
    } else {
        manualPdfLayout.classList.remove("outline-hidden");
    }
}

applyOutlineState();
applyFocusMode(isFocusMode, { skipRender: true });

function setOutlineHidden(isHidden) {
    if (isFocusMode) {
        applyFocusMode(false, { skipRender: true });
    }

    manualPdfLayout.classList.toggle("outline-hidden", isHidden);
    toggleOutlineBtn.setAttribute("aria-expanded", String(!isHidden));
    sessionStorage.setItem(outlineStorageKey, isHidden ? "true" : "false");

    setTimeout(function () {
        if (!isHidden) {
            syncOutlineToPage(currentPage);
        }

        if (scaleMode !== "custom") {
            queueRenderPage(currentPage);
        }
    }, 180);
}

toggleOutlineBtn.addEventListener("click", function () {
    if (!isMobileViewport() && !embedded) {
        setOutlineHidden(!manualPdfLayout.classList.contains("outline-hidden"));
    }
});

if (!embedded) {
    mobileViewerNav = window.initMobileViewerNav(viewerPage, {
        onContents: () => syncOutlineToPage(currentPage),
        searchController: mobilePdfSearch,
    });
}

const outlineCollapseBtn = document.getElementById("outline-collapse-toggle");

if (outlineCollapseBtn) {
    outlineCollapseBtn.addEventListener("click", function () {
        toggleOutlineBtn.click();
    });
}

function loadPdfDocument(sourceUrl, triedFallback) {
    pdfjsLib
        .getDocument(
            mergedChapters.length
                ? {
                      url: sourceUrl,
                      disableAutoFetch: true,
                      disableStream: true,
                      rangeChunkSize: 1048576,
                  }
                : sourceUrl,
        )
        .promise.then(function (pdfDoc_) {
            pdfDoc = pdfDoc_;
            pageCountSpan.textContent = pdfDoc.numPages;

            const mobilePageTotal =
                document.getElementById("mobile-page-total");

            if (mobilePageTotal) {
                mobilePageTotal.textContent = pdfDoc.numPages;
            }

            if (currentPage > pdfDoc.numPages) {
                currentPage = 1;
            }
            updateViewerSearchCount();
            updateViewerSearchControlMode();

            if (viewMode === "matches" && matchingPages.length > 0) {
                renderAllMatches();
            } else {
                singlePageViewer.classList.remove("d-none");
                multiPageViewer.classList.add("d-none");

                setScaleMode(isMobileViewport() ? "width" : "page");
                applyFocusMode(isFocusMode, { skipRender: true });
                renderPage(currentPage);
            }

            loadOutline();
            if (pendingViewerSearch) {
                const pending = pendingViewerSearch;
                pendingViewerSearch = null;
                runViewerSearch(pending.query, pending.range);
            }
        })
        .catch(function (error) {
            console.error("PDF Load Error:", error);

            if (
                !triedFallback &&
                fallbackPdfUrl &&
                fallbackPdfUrl !== sourceUrl
            ) {
                showViewerLoading("PDF를 다시 불러오는 중…");
                loadPdfDocument(fallbackPdfUrl, true);
                return;
            }

            outlineContainer.innerHTML =
                '<div class="outline-empty">PDF를 불러오지 못했습니다.</div>';

            viewerPdfLoadFailed = true;
            if (pendingViewerSearch) {
                pendingViewerSearch = null;
                showViewerSearchUnavailable();
            }
            showViewerError("PDF를 불러오지 못했습니다.");
            postWorkspaceMessage("load-error", {
                message: "PDF를 불러오지 못했습니다.",
            });
        });
}

if (!pdfUrl) {
    viewerPdfLoadFailed = true;
    outlineContainer.innerHTML =
        '<div class="outline-empty">PDF를 불러올 수 없습니다.</div>';
    showViewerError("PDF를 불러올 수 없습니다.");
    postWorkspaceMessage("load-error", {
        message: "PDF를 불러올 수 없습니다.",
    });
} else {
    loadPdfDocument(pdfUrl, false);
}

function createTextLayerForPage(pageNumber, page, viewport, wrapper) {
    const layer = document.createElement("div");
    layer.className = "text-layer dynamic-text-layer";

    layer.style.position = "absolute";
    layer.style.left = "0";
    layer.style.top = "0";
    layer.style.width = viewport.width + "px";
    layer.style.height = viewport.height + "px";
    layer.style.zIndex = "2";
    layer.style.opacity = "1";
    layer.style.lineHeight = "1";
    layer.style.overflow = "hidden";

    wrapper.appendChild(layer);

    getTextContentForPage(pageNumber, page).then(function (textContent) {
        const matchedItemIndexes = buildTextItemMatchIndexes(
            textContent.items,
            parsedSearch,
        );

        textContent.items.forEach(function (item, index) {
            const span = document.createElement("span");
            const text = item.str || "";

            span.textContent = text;

            const transform = pdfjsLib.Util.transform(
                viewport.transform,
                item.transform,
            );

            const fontHeight = Math.hypot(transform[2], transform[3]);
            const fontWidthScale =
                Math.hypot(transform[0], transform[1]) /
                Math.max(fontHeight, 1);

            span.style.position = "absolute";
            span.style.whiteSpace = "pre";
            span.style.transformOrigin = "0 0";
            span.style.color = "transparent";
            span.style.left = transform[4] + "px";
            span.style.top = transform[5] - fontHeight + "px";
            span.style.fontSize = fontHeight + "px";
            span.style.transform = "scaleX(" + fontWidthScale + ")";

            if (isMatchedText(text) || matchedItemIndexes.has(index)) {
                span.classList.add("highlight-text");
            }

            layer.appendChild(span);
        });
    });
}

function renderMatchPage(pageNumber) {
    return getPdfPage(pageNumber).then(function (page) {
        const pageScale = getFitScale(page);
        const viewport = page.getViewport({ scale: pageScale });

        const pageBox = document.createElement("div");
        pageBox.className = "match-page-box mb-4";

        const label = document.createElement("div");
        label.className = "match-page-label text-start fw-bold mb-2";
        label.textContent = "Page " + pageNumber;

        const wrapper = document.createElement("div");
        wrapper.className = "pdf-viewer-wrap";
        wrapper.style.position = "relative";
        wrapper.style.display = "inline-block";

        const pageCanvas = document.createElement("canvas");
        pageCanvas.height = viewport.height;
        pageCanvas.width = viewport.width;
        pageCanvas.style.width = viewport.width + "px";
        pageCanvas.style.height = viewport.height + "px";

        wrapper.appendChild(pageCanvas);
        pageBox.appendChild(label);
        pageBox.appendChild(wrapper);
        multiPageViewer.appendChild(pageBox);

        return page
            .render({
                canvasContext: pageCanvas.getContext("2d"),
                viewport: viewport,
            })
            .promise.then(function () {
                createTextLayerForPage(pageNumber, page, viewport, wrapper);
            });
    });
}

function renderAllMatches() {
    singlePageViewer.classList.add("d-none");
    multiPageViewer.classList.remove("d-none");
    multiPageViewer.innerHTML = "";

    if (!matchingPages.length) {
        multiPageViewer.innerHTML =
            '<div class="alert alert-secondary">검색 결과 페이지가 없습니다.</div>';
        return;
    }

    const status = document.createElement("p");
    status.className = "viewer-progress-message";
    status.setAttribute("role", "status");
    status.setAttribute("data-search-busy", "");
    status.textContent = "검색 결과 페이지를 불러오는 중…";
    multiPageViewer.append(status);

    Promise.allSettled(matchingPages.map(renderMatchPage)).then(function (results) {
        if (!status.isConnected) return;
        if (results.some((result) => result.status === "rejected")) {
            status.removeAttribute("data-search-busy");
            status.textContent = "일부 검색 결과 페이지를 불러오지 못했습니다.";
        } else {
            status.remove();
        }
    });
}

async function searchPdfPages(query, range) {
    const parsed = parseViewerSearchQuery(query);

    if (!parsed.value || !pdfDoc) {
        return [];
    }

    const results = [];

    const start = range?.start ?? 1;
    const end = Math.min(range?.end ?? pdfDoc.numPages, pdfDoc.numPages);
    for (let pageNumber = start; pageNumber <= end; pageNumber++) {
        const page = await getPdfPage(pageNumber);
        const textContent = await getTextContentForPage(pageNumber, page);

        const pageText = textContent.items
            .map(function (item) {
                return item.str || "";
            })
            .join(" ");

        if (isTextMatchedByParsedSearch(pageText, parsed)) {
            results.push(pageNumber);
        }
    }

    return results;
}

function isTextMatchedByParsedSearch(text, parsed) {
    if (!parsed.value) {
        return false;
    }

    const normalizedText = normalizeText(text);

    if (parsed.mode === "wildcard") {
        return parsed.regex ? parsed.regex.test(normalizedText) : false;
    }

    return parsed.regex
        ? parsed.regex.test(normalizedText)
        : containsExactSearchValue(normalizedText, parsed.value);
}

function lowerBoundMatch(pageNumber) {
    let low = 0;
    let high = viewerSearchMatches.length;

    while (low < high) {
        const mid = (low + high) >> 1;

        if (viewerSearchMatches[mid] < pageNumber) {
            low = mid + 1;
        } else {
            high = mid;
        }
    }

    return low;
}

function countMatchesInRange(start, end) {
    const from = lowerBoundMatch(start);
    const to = lowerBoundMatch(end + 1);

    return {
        count: Math.max(to - from, 0),
        first: to > from ? viewerSearchMatches[from] : null,
    };
}

function expandOutlineItem(item) {
    const childList = item.querySelector(":scope > .outline-list");
    const toggle = item.querySelector(
        ":scope > .outline-row .outline-toggle-btn",
    );

    if (!childList || !toggle) {
        return;
    }

    const icon = toggle.querySelector(".toggle-icon");

    childList.classList.remove("outline-children-collapsed");
    toggle.classList.add("is-open");
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-label", "하위 목차 접기");

    if (icon) {
        icon.innerHTML = "▼";
    }
}

function clearOutlineSearch() {
    outlinePanel.classList.remove("has-search-results");

    outlineContainer
        .querySelectorAll(".outline-match-badge")
        .forEach(function (badge) {
            badge.remove();
        });
    outlineContainer
        .querySelectorAll(".outline-search-hidden")
        .forEach(function (item) {
            item.classList.remove("outline-search-hidden");
        });
    outlineContainer
        .querySelectorAll(".outline-row[data-match-page]")
        .forEach(function (row) {
            delete row.dataset.matchPage;
        });
}

// Marks the contents sections that contain matches and hides the rest.
function applySearchToOutline() {
    clearOutlineSearch();

    if (
        !viewerSearchQuery ||
        !viewerSearchMatches.length ||
        !outlinePageEntries.length ||
        !pdfDoc
    ) {
        return;
    }

    const ordered = outlinePageEntries.slice().sort(function (a, b) {
        return a.order - b.order;
    });
    const rangeByRow = new Map();

    ordered.forEach(function (entry, index) {
        let end = pdfDoc.numPages;

        for (let next = index + 1; next < ordered.length; next += 1) {
            if (ordered[next].depth <= entry.depth) {
                end = Math.max(entry.pageNumber, ordered[next].pageNumber - 1);
                break;
            }
        }

        rangeByRow.set(entry.row, { start: entry.pageNumber, end: end });
    });

    // Totals are shown only on the top level that splits the contents (chapters).
    let chapterDepth = 0;
    let levelItems = Array.from(
        outlineContainer.querySelectorAll(
            ":scope > .outline-list > .outline-item",
        ),
    );

    while (levelItems.length === 1) {
        const children = levelItems[0].querySelectorAll(
            ":scope > .outline-list > .outline-item",
        );

        if (!children.length) {
            break;
        }

        levelItems = Array.from(children);
        chapterDepth += 1;
    }

    function visit(item, depth) {
        const row = item.querySelector(":scope > .outline-row");
        const childList = item.querySelector(":scope > .outline-list");
        let childCount = 0;
        let childFirst = null;

        if (childList) {
            childList
                .querySelectorAll(":scope > .outline-item")
                .forEach(function (child) {
                    const result = visit(child, depth + 1);

                    childCount += result.count;

                    if (
                        result.first !== null &&
                        (childFirst === null || result.first < childFirst)
                    ) {
                        childFirst = result.first;
                    }
                });
        }

        const range = rangeByRow.get(row);
        const result = range
            ? countMatchesInRange(range.start, range.end)
            : { count: childCount, first: childFirst };

        item.classList.toggle("outline-search-hidden", result.count === 0);

        if (result.count > 0) {
            row.dataset.matchPage = String(result.first);

            if (depth === chapterDepth) {
                const badge = document.createElement("em");

                badge.className = "outline-match-badge";
                badge.textContent = String(result.count);
                row.append(badge);
            }

            if (childCount > 0) {
                expandOutlineItem(item);
            }
        }

        return result;
    }

    outlineContainer
        .querySelectorAll(":scope > .outline-list > .outline-item")
        .forEach(function (item) {
            visit(item, 0);
        });
    outlinePanel.classList.add("has-search-results");
}

function renderViewerSearchResults() {
    clearOutlineSearch();

    if (!viewerSearchResults) {
        return;
    }

    viewerSearchResults.replaceChildren();

    if (!viewerSearchQuery) {
        viewerSearchResults.hidden = true;
        return;
    }

    viewerSearchResults.hidden = false;

    const summary = document.createElement("span");
    const clearBtn = document.createElement("button");

    summary.textContent = viewerSearchMatches.length
        ? "Search results · " + viewerSearchMatches.length + " pages"
        : "No matching pages";

    clearBtn.type = "button";
    clearBtn.className = "viewer-search-clear";
    clearBtn.textContent = "Clear";
    clearBtn.addEventListener("click", function () {
        setViewerSearchInputValue("");
        runViewerSearch("");
    });

    viewerSearchResults.append(summary, clearBtn);
    applySearchToOutline();
}

function updateViewerSearchCount() {
    if (!viewerSearchQuery) {
        setViewerSearchCount(
            currentPage + " / " + (pdfDoc ? pdfDoc.numPages : "-"),
        );
        return;
    }

    if (!viewerSearchMatches.length) {
        setViewerSearchCount("0 / 0");
        return;
    }

    setViewerSearchCount(formatViewerMatchPosition(
        viewerSearchIndex + 1,
        viewerSearchMatches.length,
    ));
}

function updateViewerSearchControlMode(busy = false) {
    const hasQuery = Boolean(viewerSearchQuery);

    if (viewerPage) {
        viewerPage.toggleAttribute("data-page-navigation", !hasQuery);
    }
    const pageControl = document.querySelector(
        ".viewer-commandbar-page-tools-group .viewer-page-control",
    );
    if (viewerPage && pageControl) {
        const showPageControl =
            hasQuery && viewerPage.hasAttribute("data-page-tools-open");
        pageControl.style.setProperty(
            "display",
            showPageControl ? "inline-flex" : "none",
            "important",
        );
    }

    viewerSearchControls.forEach(function (controls) {
        controls.hidden = false;
        controls.toggleAttribute("data-page-navigation", !hasQuery);
        controls.toggleAttribute("data-search-busy", busy);
        controls.toggleAttribute(
            "data-has-matches",
            hasQuery && viewerSearchMatches.length > 0,
        );
    });

    viewerSearchPrevButtons.forEach(function (button) {
        button.textContent = hasQuery ? "Prev Match" : "Prev";
        button.setAttribute(
            "aria-label",
            hasQuery ? "이전 검색 결과" : "이전 페이지",
        );
        button.disabled = hasQuery
            ? !viewerSearchMatches.length
            : !pdfDoc || currentPage <= 1;
    });

    viewerSearchNextButtons.forEach(function (button) {
        button.textContent = hasQuery ? "Next Match" : "Next";
        button.setAttribute(
            "aria-label",
            hasQuery ? "다음 검색 결과" : "다음 페이지",
        );
        button.disabled = hasQuery
            ? !viewerSearchMatches.length
            : !pdfDoc || currentPage >= pdfDoc.numPages;
    });
}

updateViewerSearchCount();
updateViewerSearchControlMode();

function updateEmbeddedServerMatchControls() {
    if (!embedded || !viewerServerMatchControls || !serverMatchCount) return;

    const hasMatches = viewerSearchMatches.length > 0;
    serverMatchCount.textContent = hasMatches
        ? formatViewerMatchPosition(
              viewerSearchIndex + 1,
              viewerSearchMatches.length,
              viewerSearchMatches[viewerSearchIndex],
          )
        : "0 / 0";

    const updateLink = (link, index) => {
        if (!link) return;
        const pageNumber = viewerSearchMatches[index];
        link.hidden = !Number.isFinite(pageNumber);
        if (!Number.isFinite(pageNumber)) return;

        const url = new URL(window.location.href);
        url.searchParams.set("page", String(pageNumber));
        url.searchParams.set("q", viewerSearchQuery);
        url.searchParams.set("scope", "chapter");
        url.searchParams.set("embedded", "1");
        url.searchParams.set("from_search_page", "1");
        link.href = url.toString();
    };

    const hasMultipleMatches = viewerSearchMatches.length > 1;
    updateLink(
        viewerServerPrevLink,
        hasMultipleMatches
            ? (viewerSearchIndex - 1 + viewerSearchMatches.length) %
                  viewerSearchMatches.length
            : -1,
    );
    updateLink(
        viewerServerNextLink,
        hasMultipleMatches
            ? (viewerSearchIndex + 1) % viewerSearchMatches.length
            : -1,
    );
}

function showViewerSearchUnavailable() {
    setViewerSearchCount("—");
    setViewerSearchFeedback("PDF를 불러오지 못해 검색할 수 없습니다.");
}

function setViewerSearchFeedback(message = "", busy = false) {
    const isNoMatch = message === "일치하는 검색 결과가 없습니다." && !busy;

    if (viewerNoMatchFeedback) {
        viewerNoMatchFeedback.textContent = isNoMatch ? message : "";
        viewerNoMatchFeedback.classList.toggle("is-visible", isNoMatch);
    }

    viewerSearchFeedbacks.forEach(function (feedback) {
        const screenMessage = isNoMatch ? "" : message;
        feedback.textContent = screenMessage;
        feedback.classList.toggle("is-visible", Boolean(screenMessage));
        feedback.toggleAttribute("data-search-busy", Boolean(screenMessage && busy));
    });
}

async function runViewerSearch(query = getViewerSearchInputValue().trim(), chapterRange) {
    const request = ++viewerSearchRequest;
    pendingViewerSearch = null;

    setViewerSearchInputValue(query);
    viewerSearchQuery = query;
    parsedSearch = parseViewerSearchQuery(query);

    if (viewerPage) {
        viewerPage.toggleAttribute("data-client-search-active", Boolean(query));
        viewerPage.classList.toggle("viewer-has-query", Boolean(query));
    }

    if (embedded && serverMatchCount) {
        serverMatchCount.textContent = query ? "검색 중…" : "0 / 0";
        if (viewerServerPrevLink) viewerServerPrevLink.hidden = true;
        if (viewerServerNextLink) viewerServerNextLink.hidden = true;
    }

    if (viewerServerMatchControls) {
        viewerServerMatchControls.hidden = !query;
    }

    // A new query starts a completely fresh search session. Clear the old
    // matches and outline state before the asynchronous scan begins.
    viewerSearchMatches = [];
    viewerSearchIndex = -1;
    clearOutlineSearch();
    if (viewerSearchResults) {
        viewerSearchResults.replaceChildren();
        viewerSearchResults.hidden = true;
    }

    setViewerSearchFeedback();
    updateViewerSearchCount();
    updateViewerSearchControlMode(Boolean(query));
    if (query) {
        setViewerSearchCount("검색 중…");
    }

    if (!query) {
        if (pdfDoc) goToPage(currentPage, { silent: true });
        return;
    }

    if (chapterRange === undefined) {
        const chapter = embedded && viewerPage.hasAttribute("data-mobile-pdf-search-open")
            ? mergedChapterAt(currentPage)
            : null;
        chapterRange = chapter ? { start: chapter.start, end: chapter.start + chapter.count - 1 } : null;
    }
    if (query && !pdfDoc) {
        if (viewerPdfLoadFailed) {
            showViewerSearchUnavailable();
        } else {
            pendingViewerSearch = { query, range: chapterRange };
            setViewerSearchFeedback("PDF를 불러오는 중… 준비되면 검색합니다.", true);
        }
        return;
    }
    if (query) setViewerSearchFeedback("PDF에서 검색 중…", true);
    let matches;
    try {
        matches = await searchPdfPages(query, chapterRange);
    } catch (error) {
        if (request !== viewerSearchRequest) return;
        console.warn("PDF search failed", error);
        viewerSearchMatches = [];
        setViewerSearchCount("—");
        updateViewerSearchControlMode();
        setViewerSearchFeedback("검색을 완료하지 못했습니다.");
        return;
    }
    if (request !== viewerSearchRequest) return;
    setViewerSearchFeedback();
    viewerSearchMatches = matches;
    viewerSearchIndex = 0;
    renderViewerSearchResults();
    updateViewerSearchCount();
    updateEmbeddedServerMatchControls();
    updateViewerSearchControlMode();

    if (!matches.length) {
        if (query) setViewerSearchFeedback("일치하는 검색 결과가 없습니다.");
        updateEmbeddedServerMatchControls();
        if (pdfDoc) goToPage(currentPage, { silent: true });
        return;
    }

    goToPage(viewerSearchMatches[viewerSearchIndex]);
}

function goToSearchMatch(index) {
    if (!viewerSearchMatches.length) {
        return;
    }

    if (index < 0) {
        index = viewerSearchMatches.length - 1;
    }

    if (index >= viewerSearchMatches.length) {
        index = 0;
    }

    viewerSearchIndex = index;
    updateViewerSearchCount();
    updateEmbeddedServerMatchControls();
    goToPage(viewerSearchMatches[viewerSearchIndex]);
}

viewerSearchButtons.forEach(function (button) {
    button.addEventListener("click", function () {
        runViewerSearch();
    });
});

viewerClearQueryButtons.forEach(function (button) {
    button.addEventListener("click", function () {
        const input = button
            .closest(".viewer-query-field")
            ?.querySelector("[data-viewer-search-input]");
        setViewerSearchInputValue("");
        runViewerSearch("");
        input?.focus({ preventScroll: true });
    });
});

viewerSearchInputs.forEach(function (input) {
    input.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.isComposing) {
            runViewerSearch(input.value.trim());
        }
    });
});

viewerSearchPrevButtons.forEach(function (button) {
    button.addEventListener("click", function () {
        if (viewerSearchQuery) {
            goToSearchMatch(viewerSearchIndex - 1);
        } else {
            goToPage(currentPage - 1);
        }
    });
});

viewerSearchNextButtons.forEach(function (button) {
    button.addEventListener("click", function () {
        if (viewerSearchQuery) {
            goToSearchMatch(viewerSearchIndex + 1);
        } else {
            goToPage(currentPage + 1);
        }
    });
});

let wheelLock = false;

pdfContainer.addEventListener(
    "wheel",
    function (event) {
        if (!pdfDoc) {
            return;
        }

        if (isMobileViewport()) {
            return;
        }

        if (event.ctrlKey) {
            event.preventDefault();
            event.stopPropagation();

            setScaleMode("custom");

            if (event.deltaY < 0) {
                scale = Math.min(scale + 0.1, 4);
            } else {
                scale = Math.max(scale - 0.1, 0.5);
            }

            queueRenderPage(currentPage);
            return;
        }

        if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();

        if (wheelLock) {
            return;
        }

        wheelLock = true;

        if (event.deltaY > 0) {
            goToPage(currentPage + 1);
        } else if (event.deltaY < 0) {
            goToPage(currentPage - 1);
        }

        setTimeout(function () {
            wheelLock = false;
        }, 350);
    },
    {
        passive: false,
    },
);

let touchStartDistance = null;

let panState = null;

pdfContainer.addEventListener("mousedown", function (event) {
    if (event.button !== 0 || event.target.closest("span, a, button")) {
        return;
    }

    const canScroll =
        pdfContainer.scrollWidth > pdfContainer.clientWidth ||
        pdfContainer.scrollHeight > pdfContainer.clientHeight;

    if (!canScroll) {
        return;
    }

    panState = {
        x: event.clientX,
        y: event.clientY,
        left: pdfContainer.scrollLeft,
        top: pdfContainer.scrollTop,
    };

    pdfContainer.classList.add("is-panning");
    event.preventDefault();
});

window.addEventListener("mousemove", function (event) {
    if (!panState) {
        return;
    }

    pdfContainer.scrollLeft = panState.left - (event.clientX - panState.x);
    pdfContainer.scrollTop = panState.top - (event.clientY - panState.y);
});

window.addEventListener("mouseup", function () {
    if (!panState) {
        return;
    }

    panState = null;
    pdfContainer.classList.remove("is-panning");
});

function getDistance(touches) {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;

    return Math.sqrt(dx * dx + dy * dy);
}

pdfContainer.addEventListener(
    "touchstart",
    function (event) {
        if (event.touches.length === 2) {
            touchStartDistance = getDistance(event.touches);
        }
    },
    { passive: true },
);

pdfContainer.addEventListener(
    "touchmove",
    function (event) {
        if (event.touches.length !== 2) {
            return;
        }

        event.preventDefault();

        const currentDistance = getDistance(event.touches);

        if (!touchStartDistance) {
            touchStartDistance = currentDistance;
            return;
        }

        const delta = (currentDistance - touchStartDistance) / 250;

        setScaleMode("custom");

        scale = Math.min(Math.max(scale + delta, MIN_SCALE), MAX_SCALE);

        touchStartDistance = currentDistance;

        queueRenderPage(currentPage);
    },
    { passive: false },
);

pdfContainer.addEventListener("touchend", function () {
    touchStartDistance = null;
});

const mobilePrev = document.getElementById("mobile-prev-page");

const mobileNext = document.getElementById("mobile-next-page");

const mobileCurrent = document.getElementById("mobile-page-current");

const mobileTotal = document.getElementById("mobile-page-total");

if (mobileTotal && pageCountSpan) {
    mobileTotal.textContent = pageCountSpan.textContent;
}

if (mobilePrev) {
    mobilePrev.addEventListener("click", function () {
        goToPage(currentPage - 1);
    });
}

if (mobileNext) {
    mobileNext.addEventListener("click", function () {
        goToPage(currentPage + 1);
    });
}
