(() => {
  const form = document.querySelector("#briefing-form");
  const steps = Array.from(form.querySelectorAll(".form-step[data-step]"));
  const stepLinks = Array.from(document.querySelectorAll("[data-go-step]"));
  const counter = document.querySelector("[data-step-counter]");
  const progress = document.querySelector("[data-progress-fill]");
  const feedback = form.querySelector("[data-form-feedback]");
  const submitButton = form.querySelector("[data-submit]");
  const success = document.querySelector("#success-panel");
  const successHeading = success.querySelector("[data-success-heading]");
  const successDescription = success.querySelector("[data-success-description]");

  const fields = new Map();
  for (const step of steps) {
    for (const control of step.querySelectorAll("input[name], textarea[name]")) {
      if (!fields.has(control.name)) {
        fields.set(control.name, {
          name: control.name,
          step: Number(step.dataset.step),
          type: control.type,
          controls: [],
          required: false,
          label: step.querySelector(`[data-question-label="${control.name}"]`),
          error: step.querySelector(`[data-error-for="${control.name}"]`),
        });
      }

      const field = fields.get(control.name);
      field.controls.push(control);
      field.required ||= control.required || Boolean(control.closest("fieldset[data-required]"));
    }
  }

  let currentStep = 1;
  let highestStep = 1;
  let isSending = false;
  let completed = false;
  let submission;
  let briefing;

  function readBriefing() {
    const data = new FormData(form);
    const answers = {};
    for (const { name, type } of fields.values()) {
      if (name === "consent") continue;
      answers[name] = type === "checkbox" ? data.getAll(name) : String(data.get(name) ?? "").trim();
    }
    return { answers, consent: data.has("consent") };
  }

  function getError(field, { answers, consent }) {
    if (!field.required) return "";
    if (field.name === "consent") return consent ? "" : "Autorize o uso dos dados para continuar.";
    if (answers[field.name].length) return "";

    if (field.type === "checkbox") return "Selecione pelo menos uma opção.";
    if (field.type === "radio") return "Selecione uma opção.";
    return "Preencha este campo.";
  }

  function showFieldError({ name, error, controls }, message) {
    if (error) {
      error.id ||= `error-${name}`;
      error.hidden = !message;
      error.textContent = message;
    }

    for (const control of controls) {
      if (message) {
        control.setAttribute("aria-invalid", "true");
      } else {
        control.removeAttribute("aria-invalid");
      }

      if (error) {
        const descriptions = new Set((control.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
        descriptions.delete(error.id);
        if (message) descriptions.add(error.id);
        if (descriptions.size) {
          control.setAttribute("aria-describedby", Array.from(descriptions).join(" "));
        } else {
          control.removeAttribute("aria-describedby");
        }
      }
    }

    return controls.find((control) => control.checked) ?? controls[0];
  }

  function validateStep(step, answers) {
    let firstInvalid;
    for (const field of fields.values()) {
      if (field.step !== step) continue;
      const message = getError(field, answers);
      const control = showFieldError(field, message);
      if (message && !firstInvalid) firstInvalid = control;
    }
    return firstInvalid;
  }

  form.addEventListener("briefing:validate-question", ({ detail }) => {
    const field = fields.get(detail.name);
    if (!field) return;
    const message = getError(field, readBriefing());
    const control = showFieldError(field, message);
    detail.invalidControl = message ? control : null;
  });

  function showFeedback(message) {
    feedback.hidden = !message;
    feedback.textContent = message;
  }

  function updateNavigation() {
    counter.textContent = completed ? "Etapas concluídas" : `Etapa ${currentStep} de ${steps.length}`;
    progress.style.width = `${(currentStep / steps.length) * 100}%`;
    progress.closest('[role="progressbar"]')?.setAttribute("aria-valuenow", String(currentStep));

    for (const link of stepLinks) {
      const index = Number(link.dataset.goStep);
      const active = !completed && index === currentStep;
      const passed = completed || (!active && index < highestStep);
      link.disabled = completed || isSending || index > highestStep;
      link.classList.toggle("is-current", active);
      link.classList.toggle("is-complete", passed);
      if (active) {
        link.setAttribute("aria-current", "step");
      } else {
        link.removeAttribute("aria-current");
      }
    }
  }

  function changeStep(nextStep, moveFocus = true) {
    currentStep = nextStep;
    highestStep = Math.max(highestStep, nextStep);
    for (const step of steps) step.hidden = Number(step.dataset.step) !== currentStep;
    showFeedback("");
    updateNavigation();
    if (moveFocus) steps[currentStep - 1].querySelector("[data-step-heading]").focus();
  }

  function navigateTo(nextStep) {
    if (isSending || completed || nextStep === currentStep) return;

    if (nextStep > currentStep) {
      const firstInvalid = validateStep(currentStep, readBriefing());
      if (firstInvalid) {
        firstInvalid.focus();
        return;
      }
    }

    changeStep(nextStep);
  }

  function createSubmissionId() {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  async function saveBriefing(briefing) {
    if (location.protocol === "file:") return false;

    const key = JSON.stringify(briefing);
    if (submission?.key !== key) submission = { key, id: createSubmissionId() };

    const response = await fetch("/api/briefings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: submission.id, ...briefing }),
      signal: AbortSignal.timeout(15000),
    });

    if (response.status === 404 || response.status === 405 || response.status === 501) return false;
    if (response.status === 413) {
      throw new Error("As respostas ultrapassam o tamanho aceito pelo servidor. Reduza os textos e tente novamente.", { cause: 413 });
    }
    if (!response.ok) throw new Error();
    if (!response.headers.get("Content-Type")?.includes("application/json")) return false;

    const result = await response.json();
    if (result.id !== submission.id) throw new Error();
    return true;
  }

  function showSuccess(saved, answers) {
    briefing = answers;
    completed = true;
    form.hidden = true;
    success.hidden = false;
    successHeading.textContent = saved ? "Diagnóstico enviado" : "Diagnóstico pronto para baixar";
    successDescription.textContent = saved
      ? "Suas respostas foram registradas. Você pode baixar uma cópia para guardar."
      : "Baixe uma cópia com suas respostas para compartilhar com a Consultoria Figueiredo.";
    updateNavigation();
    successHeading.focus();
  }

  function downloadBriefing() {
    if (!briefing) return;
    const lines = ["Consultoria Figueiredo", "Diagnóstico empresarial", ""];
    for (const { name, label } of fields.values()) {
      if (!label || name === "consent") continue;
      const answer = briefing.answers[name];
      lines.push(label.textContent.trim());
      if (Array.isArray(answer)) {
        lines.push(...answer.map((item) => `• ${item}`));
      } else {
        lines.push(answer);
      }
      lines.push("");
    }

    const url = URL.createObjectURL(new Blob([lines.join("\n"), "\n"], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "diagnostico-consultoria-figueiredo.txt";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  form.addEventListener("click", (event) => {
    if (event.target.closest("[data-next]")) navigateTo(currentStep + 1);
    if (event.target.closest("[data-back]")) navigateTo(currentStep - 1);
  });

  for (const link of stepLinks) {
    link.addEventListener("click", () => navigateTo(Number(link.dataset.goStep)));
  }

  form.addEventListener("input", (event) => {
    const control = event.target;
    const field = fields.get(control.name);
    if (field && control.getAttribute("aria-invalid") === "true") {
      showFieldError(field, getError(field, readBriefing()));
    }
    if (!feedback.hidden) showFeedback("");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSending || completed) return;
    if (currentStep < steps.length) {
      navigateTo(currentStep + 1);
      return;
    }

    const answers = readBriefing();
    for (let step = 1; step <= steps.length; step += 1) {
      const firstInvalid = validateStep(step, answers);
      if (firstInvalid) {
        changeStep(step, false);
        firstInvalid.focus();
        return;
      }
    }

    const enabledControls = Array.from(form.querySelectorAll("button:enabled, input:enabled, textarea:enabled"));
    isSending = true;
    enabledControls.forEach((control) => { control.disabled = true; });
    form.setAttribute("aria-busy", "true");
    showFeedback("");
    updateNavigation();

    try {
      showSuccess(await saveBriefing(answers), answers);
    } catch (error) {
      const message = error.cause === 413
        ? error.message
        : "O envio falhou. Suas respostas continuam aqui. Tente enviar novamente.";
      showFeedback(message);
    } finally {
      isSending = false;
      enabledControls.forEach((control) => { control.disabled = false; });
      form.removeAttribute("aria-busy");
      updateNavigation();
      if (!completed) submitButton.focus();
    }
  });

  success.querySelector("[data-download]").addEventListener("click", downloadBriefing);
  success.querySelector("[data-reset]")?.addEventListener("click", () => {
    form.reset();
    for (const field of fields.values()) showFieldError(field, "");
    highestStep = 1;
    completed = false;
    submission = undefined;
    briefing = undefined;
    success.hidden = true;
    form.hidden = false;
    changeStep(1);
  });

  const privacyDialog = document.querySelector("#privacy-dialog");
  for (const button of document.querySelectorAll("[data-open-privacy]")) {
    button.addEventListener("click", () => privacyDialog.showModal());
  }

  changeStep(1, false);
})();
