document.addEventListener("DOMContentLoaded", function () {
    const form = document.querySelector(".manual-search-form, [data-home-search]");
    if (!form) return;

    const aircraft = form.querySelector('select[name="aircraft"]');
    const manual = form.querySelector("[data-search-manual]");
    const scope = form.querySelector("[data-mobile-search-scope]");
    if (!aircraft || !manual || !scope) return;

    const storedManuals = form.querySelectorAll('input[type="hidden"][name="manual_type"]');
    const initialManuals = new Set(Array.from(storedManuals, (field) => field.value));
    const pickerSummary = manual.querySelector("summary");
    const summaryText = manual.querySelector("[data-search-manual-summary]");
    const hint = manual.querySelector("[data-search-manual-hint]");
    const options = Array.from(manual.querySelectorAll(".search-manual-option"), (label) => ({
        label,
        field: label.querySelector('input[type="checkbox"]'),
        text: label.querySelector("span").textContent.trim(),
    }));
    const mode = form.querySelector('input[type="hidden"][name="search_type"]');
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

    function syncSidebar(selectedManuals, closeOtherAircraft) {
        if (!tree) return;

        const hasMode = mode && !mode.disabled;
        tree.querySelectorAll("[data-search-aircraft]").forEach((branch) => {
            const selected = branch.dataset.searchAircraft === aircraft.value;
            branch.querySelector("summary").classList.toggle("active", selected);
            if (selected) {
                tree.open = true;
                branch.open = true;
            } else if (closeOtherAircraft) {
                branch.open = false;
            }
            markCurrent(branch.querySelector("[data-search-aircraft-all]"), selected && !selectedManuals.size && !hasMode);
            branch.querySelectorAll("[data-search-manual-link]").forEach((link) => {
                markCurrent(link, selected && selectedManuals.has(link.dataset.searchManualLink));
            });
        });
        markCurrent(tree.querySelector("[data-search-all]"), !aircraft.value && !selectedManuals.size && !hasMode);
        markCurrent(tree.querySelector("[data-search-common]"), !aircraft.value && selectedManuals.has("COMMON"));
        tree.querySelectorAll("[data-search-mode-link]").forEach((link) => {
            markCurrent(link, Boolean(hasMode && link.dataset.searchModeLink === mode.value));
        });
    }

    function updateScope(closeOtherAircraft = false) {
        const selectedOptions = options.filter(({ field }) => !field.disabled && field.checked);
        const selectedManuals = new Set(selectedOptions.map(({ field }) => field.value));
        const labels = [];
        if (aircraft.value) labels.push(aircraft.selectedOptions[0].textContent.trim());
        if (selectedOptions.length) labels.push(selectedOptions.map(({ text }) => text).join(", "));
        if (mode) {
            mode.disabled = selectedManuals.size > 0;
            if (!mode.disabled) {
                labels.push(mode.value === "fault" ? "Fault Code" : "Message");
            }
        }
        summaryText.textContent = selectedOptions.length > 1
            ? `${selectedOptions.length}개 선택`
            : selectedOptions[0]?.text || "전체 매뉴얼";
        manual.classList.toggle("has-selection", selectedManuals.size > 0);
        scope.textContent = labels.join(" · ");
        syncSidebar(selectedManuals, closeOtherAircraft);
    }

    function updateOptions(values, closeOtherAircraft = false) {
        let hasOptions = false;
        for (const { label, field } of options) {
            const available = label.dataset.aircraft === aircraft.value;
            label.hidden = !available;
            field.disabled = !available;
            field.checked = available && values.has(field.value);
            hasOptions ||= available;
        }
        hint.textContent = hasOptions
            ? "여러 매뉴얼을 선택할 수 있습니다."
            : aircraft.value
                ? "선택할 수 있는 매뉴얼이 없습니다."
                : "기종을 선택하면 매뉴얼 목록이 표시됩니다.";
        updateScope(closeOtherAircraft);
    }

    aircraft.addEventListener("change", function () {
        manual.open = false;
        updateOptions(new Set(), true);
    });
    manual.addEventListener("change", () => updateScope());
    document.addEventListener("click", (event) => {
        if (manual.open && !manual.contains(event.target)) manual.open = false;
    });
    manual.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !manual.open) return;
        manual.open = false;
        pickerSummary.focus();
    });
    storedManuals.forEach((field) => { field.disabled = true; });
    updateAircraftLabels();
    updateOptions(initialManuals);
    phoneViewport.addEventListener("change", () => {
        updateAircraftLabels();
        updateScope();
    });
    form.classList.add("is-search-ready");
});
