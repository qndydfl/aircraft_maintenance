(() => {
    "use strict";

    const timeFormatters = {
        utc: new Intl.DateTimeFormat("en-GB", {
            timeZone: "UTC",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
        }),
        kst: new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Seoul",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
        }),
    };
    const dateFormatters = {
        utc: new Intl.DateTimeFormat("en-GB", {
            timeZone: "UTC",
            weekday: "short",
            day: "2-digit",
            month: "short",
            year: "numeric",
        }),
        kst: new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Seoul",
            weekday: "short",
            day: "2-digit",
            month: "short",
            year: "numeric",
        }),
    };

    const updateClocks = () => {
        const now = new Date();

        ["utc", "kst"].forEach((zone) => {
            const clock = document.querySelector(`[data-home-clock="${zone}"]`);
            const date = document.querySelector(`[data-home-date="${zone}"]`);

            if (clock) clock.textContent = timeFormatters[zone].format(now);
            if (date) date.textContent = dateFormatters[zone].format(now);
        });
    };

    updateClocks();
    window.setInterval(updateClocks, 1000);

    const mediaDialog = document.querySelector("[data-home-media-preview-dialog]");
    let syncMediaRotation = () => {};
    const mediaCarousel = document.querySelector("[data-home-media-carousel]");
    if (mediaCarousel && window.bootstrap?.Carousel) {
        const video = mediaCarousel.querySelector("video");
        const titleKind = document.querySelector("[data-home-media-title-kind]");
        const titleName = document.querySelector("[data-home-media-title-name]");
        const interval = Number(mediaCarousel.dataset.homeMediaInterval) * 1000;
        const carousel = window.bootstrap.Carousel.getOrCreateInstance(mediaCarousel, {
            interval,
            pause: false,
        });
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let pointerInside = false;
        let keyboardFocusInside = false;

        syncMediaRotation = () => {
            if (!reducedMotion.matches && !pointerInside && !keyboardFocusInside
                && !mediaDialog?.open
                && (!video || video.paused || video.ended)) {
                carousel.cycle();
            } else {
                carousel.pause();
            }
        };
        mediaCarousel.addEventListener("pointerenter", (event) => {
            if (event.pointerType === "mouse") {
                pointerInside = true;
                syncMediaRotation();
            }
        });
        mediaCarousel.addEventListener("pointerleave", (event) => {
            if (event.pointerType === "mouse") {
                pointerInside = false;
                syncMediaRotation();
            }
        });
        mediaCarousel.addEventListener("focusin", (event) => {
            keyboardFocusInside = event.target.matches(":focus-visible");
            syncMediaRotation();
        });
        mediaCarousel.addEventListener("focusout", (event) => {
            if (!mediaCarousel.contains(event.relatedTarget)) {
                keyboardFocusInside = false;
                syncMediaRotation();
            }
        });
        reducedMotion.addEventListener("change", syncMediaRotation);
        ["play", "pause", "ended"].forEach((name) => video?.addEventListener(name, syncMediaRotation));
        mediaCarousel.addEventListener("slide.bs.carousel", () => {
            mediaCarousel.querySelector(".carousel-item.active video")?.pause();
        });
        mediaCarousel.addEventListener("slid.bs.carousel", (event) => {
            const slide = event.relatedTarget;
            const { homeMediaKind, homeMediaName } = slide.dataset;
            titleKind.textContent = homeMediaKind;
            titleName.textContent = homeMediaName;
            titleName.hidden = !homeMediaName;

            const activeVideo = slide.querySelector("video");
            if (activeVideo) {
                activeVideo.currentTime = 0;
                activeVideo.muted = true;
                activeVideo.play().catch(syncMediaRotation);
            }
        });
        syncMediaRotation();
    }

    if (typeof mediaDialog?.showModal === "function") {
        const previewImage = mediaDialog.querySelector("img");
        const previewTitle = mediaDialog.querySelector("[data-home-media-preview-title]");
        const triggers = Array.from(document.querySelectorAll("[data-home-media-preview]"));
        const position = mediaDialog.querySelector("[data-home-media-preview-position]");
        let previewIndex = 0;

        const showPreview = (index) => {
            previewIndex = (index + triggers.length) % triggers.length;
            const trigger = triggers[previewIndex];
            previewImage.src = trigger.href;
            previewImage.alt = trigger.previousElementSibling.alt;
            previewTitle.textContent = trigger.closest(".carousel-item").dataset.homeMediaName || "이미지 크게 보기";
            position.textContent = triggers.length > 1 ? `${previewIndex + 1} / ${triggers.length}` : "";
        };

        triggers.forEach((trigger, index) => {
            trigger.addEventListener("click", (event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                showPreview(index);
                mediaDialog.showModal();
                syncMediaRotation();
            });
        });
        if (triggers.length > 1) {
            mediaDialog.querySelectorAll("[data-home-media-preview-step]").forEach((button) => {
                button.hidden = false;
                button.addEventListener("click", () => {
                    showPreview(previewIndex + Number(button.dataset.homeMediaPreviewStep));
                });
            });
            mediaDialog.addEventListener("keydown", (event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                showPreview(previewIndex + (event.key === "ArrowLeft" ? -1 : 1));
            });
        }
        mediaDialog.querySelector("[data-home-media-preview-close]").addEventListener("click", () => {
            mediaDialog.close();
        });
        mediaDialog.addEventListener("close", () => {
            previewImage.removeAttribute("src");
            syncMediaRotation();
        });
    }

    document.querySelectorAll("[data-aircraft-family]").forEach((family) => {
        const picker = family.querySelector(".home-aircraft-family-picker");
        const select = family.querySelector("[data-aircraft-family-select]");
        const variants = family.querySelectorAll("[data-aircraft-variant]");

        const showSelectedVariant = () => {
            variants.forEach((variant) => {
                variant.hidden = variant.dataset.aircraftVariant !== select.value;
            });
        };

        select.addEventListener("change", showSelectedVariant);
        showSelectedVariant();
        picker.hidden = false;
    });
})();
