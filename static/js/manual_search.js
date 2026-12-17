document.addEventListener("DOMContentLoaded", function () {
    const form = document.querySelector(
        ".manual-search-form, [data-home-search]",
    );
    if (!form) return;

    const aircraft = form.querySelector('select[name="aircraft"]');
    const aircraftSheet = form.querySelector("[data-search-aircraft-sheet]");
    const aircraftTrigger = form.querySelector(
        "[data-search-aircraft-trigger]",
    );
    const aircraftSummary = form.querySelector(
        "[data-search-aircraft-summary]",
    );
    const aircraftChoices = aircraftSheet?.querySelectorAll(
        "[data-search-aircraft-choice]",
    );
    const manual = form.querySelector("[data-search-manual]");
    const manualTrigger = form.querySelector("[data-search-manual-trigger]");
    const scope = form.querySelector("[data-mobile-search-scope]");
    if (
        !aircraft ||
        !aircraftTrigger ||
        !manualTrigger ||
        !scope ||
        typeof aircraftSheet?.showModal !== "function" ||
        typeof manual?.showModal !== "function"
    )
        return;

    const storedManuals = form.querySelectorAll(
        'input[type="hidden"][name="manual_type"]',
    );
    const initialManuals = new Set(
        Array.from(storedManuals, (field) => field.value),
    );
    const summaryText = manualTrigger.querySelector(
        "[data-search-manual-summary]",
    );
    const hint = manual.querySelector("[data-search-manual-hint]");
    const options = Array.from(
        manual.querySelectorAll(".search-manual-option"),
        (label) => ({
            label,
            field: label.querySelector('input[type="checkbox"]'),
            text: label.querySelector("span").textContent.trim(),
        }),
    );
    const mode = form.querySelector('input[type="hidden"][name="search_type"]');
    const tree = form.dataset.searchRoute
        ? document.querySelector(
              `[data-search-tree="${form.dataset.searchRoute}"]`,
          )
        : null;
    const phoneViewport = window.matchMedia("(max-width: 50rem)");
    const aircraftLabels = Array.from(
        aircraft.querySelectorAll("[data-aircraft-name]"),
        (option) => ({
            option,
            desktopLabel: option.textContent.trim(),
        }),
    );

    function updateAircraftLabels() {
        for (const { option, desktopLabel } of aircraftLabels) {
            option.textContent = phoneViewport.matches
                ? option.dataset.aircraftName
                : desktopLabel;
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
            branch
                .querySelector("summary")
                .classList.toggle("active", selected);
            if (selected) {
                tree.open = true;
                branch.open = true;
            } else if (closeOtherAircraft) {
                branch.open = false;
            }
            markCurrent(
                branch.querySelector("[data-search-aircraft-all]"),
                selected && !selectedManuals.size && !hasMode,
            );
            branch
                .querySelectorAll("[data-search-manual-link]")
                .forEach((link) => {
                    markCurrent(
                        link,
                        selected &&
                            selectedManuals.has(link.dataset.searchManualLink),
                    );
                });
        });
        markCurrent(
            tree.querySelector("[data-search-all]"),
            !aircraft.value && !selectedManuals.size && !hasMode,
        );
        markCurrent(
            tree.querySelector("[data-search-common]"),
            !aircraft.value && selectedManuals.has("COMMON"),
        );
        tree.querySelectorAll("[data-search-mode-link]").forEach((link) => {
            markCurrent(
                link,
                Boolean(hasMode && link.dataset.searchModeLink === mode.value),
            );
        });
    }

    function updateScope(closeOtherAircraft = false) {
        const selectedOptions = options.filter(
            ({ field }) => !field.disabled && field.checked,
        );
        const selectedManuals = new Set(
            selectedOptions.map(({ field }) => field.value),
        );
        const labels = [];
        const aircraftLabel =
            aircraft.selectedOptions[0]?.textContent.trim() || "전체 기종";
        aircraftSummary.textContent = aircraftLabel;
        aircraftTrigger.classList.toggle(
            "has-selection",
            Boolean(aircraft.value),
        );
        aircraftChoices.forEach((choice) => {
            choice.setAttribute(
                "aria-pressed",
                String(choice.dataset.searchAircraftChoice === aircraft.value),
            );
        });
        if (aircraft.value) labels.push(aircraftLabel);
        if (selectedOptions.length)
            labels.push(selectedOptions.map(({ text }) => text).join(", "));
        if (mode) {
            mode.disabled = selectedManuals.size > 0;
            if (!mode.disabled) {
                labels.push(mode.value === "fault" ? "Fault Code" : "Message");
            }
        }
        summaryText.textContent =
            selectedOptions.length > 1
                ? `${selectedOptions.length}개 선택`
                : selectedOptions[0]?.text || "전체 매뉴얼";
        manualTrigger.classList.toggle(
            "has-selection",
            selectedManuals.size > 0,
        );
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

    function connectSheet(trigger, sheet) {
        let startedOnBackdrop = false;

        trigger.addEventListener("click", () => {
            if (sheet.open) return;
            startedOnBackdrop = false;
            sheet.showModal();
        });
        sheet
            .querySelector("[data-search-picker-close]")
            .addEventListener("click", () => sheet.close());
        sheet.addEventListener("pointerdown", (event) => {
            startedOnBackdrop = event.target === sheet;
        });
        sheet.addEventListener("click", (event) => {
            if (startedOnBackdrop && event.target === sheet) sheet.close();
            startedOnBackdrop = false;
        });
        sheet.addEventListener("close", () =>
            trigger.focus({ preventScroll: true }),
        );
        trigger.hidden = false;
    }

    connectSheet(aircraftTrigger, aircraftSheet);
    connectSheet(manualTrigger, manual);
    aircraftChoices.forEach((choice) => {
        choice.addEventListener("click", () => {
            const value = choice.dataset.searchAircraftChoice;
            if (aircraft.value !== value) {
                aircraft.value = value;
                updateOptions(new Set(), true);
            }
            aircraftSheet.close();
        });
    });
    manual.addEventListener("change", () => updateScope());
    aircraft.hidden = true;
    form.querySelector(`label[for="${aircraft.id}"]`).htmlFor =
        aircraftTrigger.id;
    storedManuals.forEach((field) => {
        field.disabled = true;
    });
    updateAircraftLabels();
    updateOptions(initialManuals);
    phoneViewport.addEventListener("change", () => {
        updateAircraftLabels();
        updateScope();
    });
    form.classList.add("is-search-ready");
});
