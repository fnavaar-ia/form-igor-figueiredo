(() => {
  const reception = document.querySelector("#recepcao");
  const panel = document.querySelector("#formulario");
  const workspace = document.querySelector(".workspace");
  const skipLink = document.querySelector(".skip-link");

  function showView(moveFocus) {
    const showForm = window.location.hash === "#formulario";
    const view = showForm ? "form" : "reception";
    if (document.documentElement.dataset.view === view) return;

    reception.hidden = showForm;
    panel.hidden = !showForm;
    document.documentElement.dataset.view = view;
    skipLink.href = showForm ? "#formulario" : "#recepcao";
    skipLink.textContent = showForm ? "Ir para o formulário" : "Ir para o conteúdo";
    workspace.scrollTop = 0;
    if (moveFocus) (showForm ? panel : reception).focus({ preventScroll: true });
  }

  window.addEventListener("hashchange", () => showView(true));
  showView(false);
})();
