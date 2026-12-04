document.addEventListener("DOMContentLoaded", function () {
    const form = document.querySelector(".manual-search-form, [data-home-search]");
    if (!form) return;

    const aircraft = form.querySelector('select[name="aircraft"]');
    const manual = form.querySelector("[data-search-manual]");
    const scope = form.querySelector("[data-mobile-search-scope]");
    if (!aircraft || !manual || !scope) return;

    const storedFields = form.querySelectorAll('input[name="manual_type"], input[name="search_type"]');
    const initialManual = Array.from(storedFields)
        .find((field) => field.name === "manual_type")?.value || "";
    const options = Array.from(manual.options);
    const mode = form.querySelector("[data-mobile-mode]");
    const modePanel = form.querySelector("[data-mobile-mode-panel]");
    const tree = form.dataset.searchRoute
        ? document.querySelector(`[data-search-tree="${form.dataset.searchRoute}"]`)
        : null;
    const phoneViewport = window.matchMedia("(max-width: 48rem)");
    const aircraftLabels = Array.from(aircraft.querySelectorAll("[data-aircraft-name]"), (option) => ({
        option,
        desktopLabel: option.textContent.trim(),
    }));

    function updateAircraftLabels() {
        for (const { option, desktopLabel } of aircraftLabels) {
            option.textContent = phoneViewport.matches ? option.dataset.aircraftName : desktopLabel;
        }
    }

    function markCurrent(element, selected) {
        if (!element) return;
        element.classList.toggle("active", selected);
        if (selected) {
            element.setAttribute("aria-current", "true");
        } else {
            element.removeAttribute("aria-current");
        }
    }

    function syncSidebar(closeOtherAircraft) {
        if (!tree) return;

        const hasMode = mode && !mode.disabled && mode.value !== "all";
        tree.querySelectorAll("[data-search-aircraft]").forEach((branch) => {
            const selected = branch.dataset.searchAircraft === aircraft.value;
            branch.querySelector("summary").classList.toggle("active", selected);
            if (selected) {
                tree.open = true;
                branch.open = true;
            } else if (closeOtherAircraft) {
                branch.open = false;
            }
            markCurrent(branch.querySelector("[data-search-aircraft-all]"), selected && !manual.value && !hasMode);
            branch.querySelectorAll("[data-search-manual-link]").forEach((link) => {
                markCurrent(link, selected && link.dataset.searchManualLink === manual.value);
            });
        });
        markCurrent(tree.querySelector("[data-search-all]"), !aircraft.value && !manual.value && !hasMode);
        markCurrent(tree.querySelector("[data-search-common]"), !aircraft.value && manual.value === "COMMON");
        tree.querySelectorAll("[data-search-mode-link]").forEach((link) => {
            markCurrent(link, Boolean(hasMode && link.dataset.searchModeLink === mode.value));
        });
    }

    function updateScope(closeOtherAircraft = false) {
        const labels = [];
        if (aircraft.value) labels.push(aircraft.selectedOptions[0].textContent.trim());
        if (manual.value) labels.push(manual.selectedOptions[0].textContent.trim());
        if (mode) {
            mode.disabled = Boolean(manual.value);
            modePanel.hidden = Boolean(manual.value);
            if (!mode.disabled && mode.value !== "all") {
                labels.push(mode.selectedOptions[0].textContent.trim());
            }
        }
        scope.textContent = labels.join(" · ");
        syncSidebar(closeOtherAircraft);
    }

    function updateOptions(value, closeOtherAircraft = false) {
        manual.replaceChildren(...options.filter(
            (option) => !option.value || option.dataset.aircraft === aircraft.value
        ));
        manual.value = Array.from(manual.options).some((option) => option.value === value)
            ? value : "";
        updateScope(closeOtherAircraft);
    }

    aircraft.addEventListener("change", function () {
        updateOptions("", true);
    });
    manual.addEventListener("change", () => updateScope());
    if (mode) mode.addEventListener("change", () => updateScope());
    storedFields.forEach((field) => { field.disabled = true; });
    manual.disabled = false;
    updateAircraftLabels();
    updateOptions(initialManual);
    phoneViewport.addEventListener("change", () => {
        updateAircraftLabels();
        updateScope();
    });
    form.classList.add("is-search-ready");
});
