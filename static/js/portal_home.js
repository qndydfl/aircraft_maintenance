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

    const briefingDialog = document.querySelector("[data-briefing-preview-dialog]");
    let syncBriefingRotation = () => {};
    const briefingCarousel = document.querySelector("[data-briefing-carousel]");
    if (briefingCarousel && window.bootstrap?.Carousel) {
        const video = briefingCarousel.querySelector("video");
        const interval = Number(briefingCarousel.dataset.briefingInterval) * 1000;
        const carousel = window.bootstrap.Carousel.getOrCreateInstance(briefingCarousel, {
            interval,
            pause: false,
        });
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let pointerInside = false;
        let keyboardFocusInside = false;

        syncBriefingRotation = () => {
            if (!reducedMotion.matches && !pointerInside && !keyboardFocusInside
                && !briefingDialog?.open
                && (!video || video.paused || video.ended)) {
                carousel.cycle();
            } else {
                carousel.pause();
            }
        };
        briefingCarousel.addEventListener("pointerenter", (event) => {
            if (event.pointerType === "mouse") {
                pointerInside = true;
                syncBriefingRotation();
            }
        });
        briefingCarousel.addEventListener("pointerleave", (event) => {
            if (event.pointerType === "mouse") {
                pointerInside = false;
                syncBriefingRotation();
            }
        });
        briefingCarousel.addEventListener("focusin", (event) => {
            keyboardFocusInside = event.target.matches(":focus-visible");
            syncBriefingRotation();
        });
        briefingCarousel.addEventListener("focusout", (event) => {
            if (!briefingCarousel.contains(event.relatedTarget)) {
                keyboardFocusInside = false;
                syncBriefingRotation();
            }
        });
        reducedMotion.addEventListener("change", syncBriefingRotation);
        ["play", "pause", "ended"].forEach((name) => video?.addEventListener(name, syncBriefingRotation));
        briefingCarousel.addEventListener("slide.bs.carousel", () => {
            briefingCarousel.querySelector(".carousel-item.active video")?.pause();
        });
        syncBriefingRotation();
    }

    if (typeof briefingDialog?.showModal === "function") {
        const previewImage = briefingDialog.querySelector("img");
        const triggers = Array.from(document.querySelectorAll("[data-briefing-preview]"));
        const position = briefingDialog.querySelector("[data-briefing-preview-position]");
        let previewIndex = 0;

        const showPreview = (index) => {
            previewIndex = (index + triggers.length) % triggers.length;
            const trigger = triggers[previewIndex];
            previewImage.src = trigger.href;
            previewImage.alt = trigger.previousElementSibling.alt;
            position.textContent = triggers.length > 1 ? `${previewIndex + 1} / ${triggers.length}` : "";
        };

        triggers.forEach((trigger, index) => {
            trigger.addEventListener("click", (event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                showPreview(index);
                briefingDialog.showModal();
                syncBriefingRotation();
            });
        });
        if (triggers.length > 1) {
            briefingDialog.querySelectorAll("[data-briefing-preview-step]").forEach((button) => {
                button.hidden = false;
                button.addEventListener("click", () => {
                    showPreview(previewIndex + Number(button.dataset.briefingPreviewStep));
                });
            });
            briefingDialog.addEventListener("keydown", (event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                showPreview(previewIndex + (event.key === "ArrowLeft" ? -1 : 1));
            });
        }
        briefingDialog.querySelector("[data-briefing-preview-close]").addEventListener("click", () => {
            briefingDialog.close();
        });
        briefingDialog.addEventListener("close", () => {
            previewImage.removeAttribute("src");
            syncBriefingRotation();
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
