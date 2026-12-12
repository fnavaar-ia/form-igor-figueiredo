(() => {
  const form = document.querySelector("#briefing-form");
  const panel = form.closest("#formulario");
  const steps = Array.from(form.querySelectorAll(".form-step[data-step]"));
  const screens = Array.from(form.querySelectorAll("[data-question-screen]"));
  const quickBack = document.querySelector("[data-quick-back]");
  const quickNext = document.querySelector("[data-quick-next]");
  const stepMenu = document.querySelector(".step-menu");
  const submitButton = form.querySelector("[data-submit]");
  const workspace = form.closest(".workspace");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (!screens.length) return;

  const screenSteps = screens.map((screen) => screen.closest(".form-step[data-step]"));
  const lastIndex = screens.length - 1;
  let currentIndex = 0;
  let moving = false;
  let forwarding = false;
  let reviewingRadio = false;
  let wasHidden = form.hidden;

  function isBusy() {
    return panel.hidden || form.hidden || form.getAttribute("aria-busy") === "true";
  }

  function updateQuickControls() {
    const unavailable = isBusy() || moving;
    quickBack.disabled = unavailable || currentIndex === 0;
    quickNext.disabled = unavailable || currentIndex === lastIndex;
  }

  function focusQuestion(screen, invalidControl) {
    if (invalidControl) {
      invalidControl.focus();
      return;
    }

    const textControl = screen.querySelector('input[type="text"], input[type="tel"], textarea');
    const label = screen.querySelector("[data-question-focus]");
    (textControl ?? label)?.focus({ preventScroll: true });
  }

  function showQuestion(index, { focus = true, invalidControl = null } = {}) {
    const changed = index !== currentIndex;
    currentIndex = index;
    for (const [screenIndex, screen] of screens.entries()) {
      const inactive = screenIndex !== index;
      screen.hidden = inactive;
      screen.inert = inactive;
    }

    if (changed && workspace) workspace.scrollTop = 0;
    if (focus) focusQuestion(screens[index], invalidControl);
    updateQuickControls();
  }

  function reconcile({ preferInvalid = false, focus = true } = {}) {
    const activeStep = steps.find((step) => !step.hidden);
    if (!activeStep) return;

    const invalidControl = preferInvalid ? activeStep.querySelector('[aria-invalid="true"]') : null;
    const invalidScreen = invalidControl?.closest("[data-question-screen]");
    const invalidIndex = screens.indexOf(invalidScreen);
    if (invalidIndex >= 0) {
      showQuestion(invalidIndex, { focus, invalidControl });
      return;
    }

    if (activeStep === screenSteps[currentIndex]) return;
    const firstIndex = screenSteps.indexOf(activeStep);
    const index = firstIndex > currentIndex ? firstIndex : screenSteps.lastIndexOf(activeStep);
    if (index >= 0) showQuestion(index, { focus });
  }

  function syncFromForm() {
    if (form.hidden) {
      if (!wasHidden && workspace) workspace.scrollTop = 0;
      wasHidden = true;
    } else if (wasHidden) {
      wasHidden = false;
      showQuestion(0);
    } else if (!moving) {
      reconcile();
    }
    updateQuickControls();
  }

  async function animateQuestion(screen, entering) {
    if (reducedMotion.matches || typeof screen.animate !== "function") return;

    const keyframes = entering
      ? [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "translateY(0)" }]
      : [{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: "translateY(-12px)" }];
    const timing = { duration: entering ? 180 : 130, easing: "ease-out", fill: "both" };
    const animation = screen.animate(keyframes, timing);
    try {
      await animation.finished;
    } catch {
      // A canceled animation can safely advance to the final visibility state.
    } finally {
      animation.cancel();
    }
  }

  function clickOriginal(button) {
    forwarding = true;
    try {
      button.click();
    } finally {
      forwarding = false;
    }
  }

  function validateQuestion(screen) {
    const detail = { name: screen.dataset.questionScreen, invalidControl: null };
    form.dispatchEvent(new CustomEvent("briefing:validate-question", { detail }));
    if (detail.invalidControl) focusQuestion(screen, detail.invalidControl);
    return !detail.invalidControl;
  }

  async function moveTo(index, originalButton = null) {
    if (isBusy() || moving || index === currentIndex || index < 0 || index > lastIndex) return;

    const previousIndex = currentIndex;
    const previousScreen = screens[previousIndex];
    const forward = index > previousIndex;
    if (forward && !validateQuestion(previousScreen)) return;

    moving = true;
    previousScreen.inert = true;
    updateQuickControls();

    try {
      await animateQuestion(previousScreen, false);
      if (originalButton) {
        previousScreen.inert = false;
        clickOriginal(originalButton);
        reconcile({ preferInvalid: forward && !screenSteps[previousIndex].hidden });
      } else {
        showQuestion(index);
      }
      await animateQuestion(screens[currentIndex], true);
    } finally {
      screens[currentIndex].inert = false;
      moving = false;
      updateQuickControls();
    }
  }

  function moveBy(direction) {
    const index = currentIndex + direction;
    if (index < 0 || index > lastIndex) return;
    const step = screenSteps[currentIndex];
    const selector = direction > 0 ? "[data-next]" : "[data-back]";
    const originalButton = step !== screenSteps[index] ? step.querySelector(selector) : null;
    if (step === screenSteps[index] || originalButton) void moveTo(index, originalButton);
  }

  form.addEventListener("click", (event) => {
    const option = event.target;
    const screen = screens[currentIndex];
    if (!(option instanceof HTMLInputElement) || option.type !== "radio") return;
    if (moving || isBusy() || !screen.contains(option) || (reviewingRadio && event.detail === 0)) return;

    // Keep the native radio activation and its input/change events ahead of navigation.
    setTimeout(() => {
      if (!event.defaultPrevented && option.checked && screen === screens[currentIndex]) moveBy(1);
    }, 0);
  });

  document.addEventListener("click", (event) => {
    if (forwarding) return;
    if (stepMenu?.open && !stepMenu.contains(event.target)) stepMenu.open = false;
    const button = event.target.closest?.("button");
    if (!button || button.disabled) return;

    const navigationButton = button.matches("[data-quick-back], [data-quick-next], [data-next], [data-back], [data-go-step]");
    if (!navigationButton && !(moving && button === submitButton)) return;
    event.preventDefault();
    event.stopPropagation();

    if (button.matches("[data-go-step]")) {
      if (stepMenu) stepMenu.open = false;
      const step = steps.find((item) => item.dataset.step === button.dataset.goStep);
      if (!step || step === screenSteps[currentIndex]) return;
      const firstIndex = screenSteps.indexOf(step);
      const index = firstIndex > currentIndex ? firstIndex : screenSteps.lastIndexOf(step);
      void moveTo(index, button);
    } else if (button !== submitButton) {
      moveBy(button.matches("[data-quick-next], [data-next]") ? 1 : -1);
    }
  }, true);

  form.addEventListener("submit", (event) => {
    if (moving) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else {
      queueMicrotask(() => {
        if (!isBusy()) reconcile({ preferInvalid: true });
      });
    }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && stepMenu?.open) {
      stepMenu.open = false;
      stepMenu.querySelector("summary")?.focus();
      return;
    }
    const target = event.target instanceof Element ? event.target : document.activeElement;
    if (event.key.startsWith("Arrow") && target.matches('input[type="radio"]')) {
      // Arrow keys can explore the radio group before the user confirms a choice.
      reviewingRadio = true;
      setTimeout(() => { reviewingRadio = false; }, 0);
      return;
    }
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (isBusy() || moving || document.querySelector("dialog[open]")) return;
    if (event.key === "Enter") {
      if (target.isContentEditable || target.closest('button, a[href], select, summary, [role="button"]')) return;
      event.preventDefault();
      if (currentIndex === lastIndex) {
        submitButton.click();
      } else {
        moveBy(1);
      }
      return;
    }

    if (!/^[a-f]$/i.test(event.key) || target.isContentEditable) return;
    if (target.matches('input:not([type="radio"]):not([type="checkbox"]), textarea, select')) return;

    const screen = screens[currentIndex];
    if (!screen.contains(target) && target !== document.body && target !== workspace) return;
    const name = screen.dataset.questionScreen;
    const optionIndex = event.key.toLowerCase().charCodeAt(0) - "a".charCodeAt(0);
    const options = screen.querySelectorAll(`input[name="${name}"]:is([type="radio"], [type="checkbox"])`);
    const option = options[optionIndex];
    if (!option || option.disabled || screen.hidden) return;

    event.preventDefault();
    option.click();
    option.focus();
  });

  const observer = new MutationObserver(syncFromForm);
  observer.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  observer.observe(form, { attributes: true, attributeFilter: ["aria-busy", "hidden"] });
  for (const step of steps) observer.observe(step, { attributes: true, attributeFilter: ["hidden"] });

  document.documentElement.dataset.questionUi = "";
  showQuestion(0, { focus: false });
})();
