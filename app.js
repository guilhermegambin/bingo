(function () {
  "use strict";

  var STORAGE_KEY = "bingo-facil-state-v1";
  var REPLAY_KEY = "bingo-facil-replay-v1";
  var PRIZE_LABELS = {
    "cinquina": "Cinquina",
    "linha": "Uma linha",
    "duas-linhas": "Duas linhas",
    "cartela-cheia": "Cartela cheia",
    "personalizada": "Premiação personalizada"
  };
  var STATUS_LABELS = {
    "aguardando": "Aguardando início",
    "em-andamento": "Sorteio em andamento",
    "pausado": "Sorteio pausado",
    "finalizado": "Bingo finalizado"
  };
  var DEFAULT_STATE = {
    gameName: "Bingo da Comunidade",
    totalBalls: 75,
    prizeType: "cartela-cheia",
    customPrize: "",
    status: "aguardando",
    drawn: [],
    lastDrawn: null,
    drawMode: "manual",
    intervalSeconds: 5,
    drawAnimationEnabled: true,
    popupEnabled: true,
    popupSeconds: 4,
    speechEnabled: true,
    winnerName: "",
    winners: [],
    showWinnersOnClient: true,
    celebrationId: "",
    roomCode: "4827",
    updatedAt: new Date().toISOString()
  };

  var hasStoredState = false;
  try { hasStoredState = Boolean(localStorage.getItem(STORAGE_KEY)); } catch (error) { hasStoredState = false; }
  var state = loadState();
  var selectedWinnerType = state.prizeType;
  var selectedManualBall = null;
  var selectedCancelBall = null;
  var autoRunning = false;
  var autoTimer = null;
  var countdownTimer = null;
  var secondsToNext = state.intervalSeconds;
  var toastTimer = null;
  var popupTimer = null;
  var replayTimer = null;
  var replayRunning = false;
  var drawAnimationTimer = null;
  var drawAnimationRunning = false;
  var celebrationTimer = null;
  var prizeSaveTimer = null;
  var channel = "BroadcastChannel" in window ? new BroadcastChannel("bingo-facil-sync") : null;

  function copy(object) {
    return JSON.parse(JSON.stringify(object));
  }

  function sanitizeState(value) {
    var result = Object.assign({}, DEFAULT_STATE, value || {});
    result.totalBalls = Number(result.totalBalls) === 90 ? 90 : 75;
    result.intervalSeconds = Math.max(2, Math.min(30, Number(result.intervalSeconds) || 5));
    result.drawAnimationEnabled = result.drawAnimationEnabled !== false;
    result.popupEnabled = result.popupEnabled !== false;
    result.popupSeconds = Math.max(1, Math.min(30, Number(result.popupSeconds) || 4));
    result.speechEnabled = result.speechEnabled !== false;
    result.showWinnersOnClient = result.showWinnersOnClient !== false;
    result.gameName = String(result.gameName || DEFAULT_STATE.gameName).slice(0, 60);
    result.roomCode = String(result.roomCode || DEFAULT_STATE.roomCode).slice(0, 8);
    result.customPrize = String(result.customPrize || "").slice(0, 80);
    result.winnerName = String(result.winnerName || "").trim().slice(0, 70);
    result.celebrationId = String(result.celebrationId || "").slice(0, 80);
    if (!Object.prototype.hasOwnProperty.call(PRIZE_LABELS, result.prizeType)) result.prizeType = "cartela-cheia";
    if (!Object.prototype.hasOwnProperty.call(STATUS_LABELS, result.status)) result.status = "aguardando";
    if (result.drawMode !== "automatico") result.drawMode = "manual";

    var rawWinners = Array.isArray(result.winners) ? result.winners : [];
    if (!rawWinners.length && result.winnerName) {
      rawWinners = [{ name: result.winnerName, type: result.prizeType, label: getPrizeLabelForType(result.prizeType, result.customPrize) }];
    }
    var winnerIds = {};
    result.winners = rawWinners.map(function (winner, index) {
      winner = winner && typeof winner === "object" ? winner : { name: winner };
      var name = String(winner.name || "").trim().slice(0, 70);
      if (!name) return null;
      var type = Object.prototype.hasOwnProperty.call(PRIZE_LABELS, winner.type) ? winner.type : "cartela-cheia";
      var label = String(winner.label || getPrizeLabelForType(type, result.customPrize)).trim().slice(0, 80);
      var id = String(winner.id || ("legacy-" + index + "-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"))).slice(0, 90);
      if (winnerIds[id]) id += "-" + index;
      winnerIds[id] = true;
      return { id: id, name: name, type: type, label: label };
    }).filter(Boolean);
    result.winnerName = result.winners.length ? result.winners[result.winners.length - 1].name : "";

    var seen = {};
    result.drawn = Array.isArray(result.drawn) ? result.drawn.filter(function (number) {
      number = Number(number);
      if (!Number.isInteger(number) || number < 1 || number > result.totalBalls || seen[number]) return false;
      seen[number] = true;
      return true;
    }).map(Number) : [];
    result.lastDrawn = result.drawn.indexOf(Number(result.lastDrawn)) >= 0 ? Number(result.lastDrawn) : (result.drawn.length ? result.drawn[result.drawn.length - 1] : null);
    return result;
  }

  function loadState() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      return sanitizeState(saved ? JSON.parse(saved) : copy(DEFAULT_STATE));
    } catch (error) {
      return copy(DEFAULT_STATE);
    }
  }

  function saveState(message, silent) {
    state = sanitizeState(state);
    state.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      if (channel) channel.postMessage(state);
    } catch (error) {
      showToast("Não foi possível salvar os dados neste navegador.", true);
    }
    render();
    if (message && !silent) showToast(message);
  }

  function receiveState(nextState) {
    if (!nextState) return;
    var incoming = sanitizeState(nextState);
    if (incoming.updatedAt === state.updatedAt) return;
    var hasNewBall = incoming.drawn.length > state.drawn.length && incoming.lastDrawn && incoming.lastDrawn !== state.lastDrawn;
    var hasNewCelebration = incoming.celebrationId && incoming.celebrationId !== state.celebrationId;
    var celebrationWinner = null;
    if (hasNewCelebration) {
      incoming.winners.forEach(function (winner) { if (winner.id === incoming.celebrationId) celebrationWinner = winner; });
      if (!celebrationWinner && incoming.winners.length) celebrationWinner = incoming.winners[incoming.winners.length - 1];
    }
    if (autoRunning && incoming.drawMode !== "automatico") {
      window.clearInterval(autoTimer);
      window.clearInterval(countdownTimer);
      autoRunning = false;
    }
    if (replayRunning && hasNewBall) stopReplay(false);
    state = incoming;
    selectedManualBall = null;
    render();
    if (hasNewBall) {
      showDrawPopup(incoming.lastDrawn);
      speakDrawnBall(incoming.lastDrawn);
    }
    if (celebrationWinner && (incoming.showWinnersOnClient || !isClientView())) showWinnerCelebration(celebrationWinner.name, celebrationWinner.label);
  }

  function showToast(message, isError) {
    var toast = document.getElementById("toast");
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.className = "toast show" + (isError ? " error" : "");
    toastTimer = window.setTimeout(function () { toast.className = "toast"; }, 2800);
  }

  function isClientView() {
    return document.getElementById("cliente").classList.contains("active");
  }

  function runDrawAnimation(onComplete) {
    if (drawAnimationRunning) return false;
    if (!state.drawAnimationEnabled) {
      onComplete();
      return true;
    }
    var overlay = document.getElementById("draw-animation");
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var duration = reduceMotion ? 300 : 2200;
    drawAnimationRunning = true;
    overlay.hidden = false;
    overlay.classList.remove("show");
    window.requestAnimationFrame(function () { overlay.classList.add("show"); });
    renderControls();
    drawAnimationTimer = window.setTimeout(function () {
      overlay.classList.remove("show");
      window.setTimeout(function () { overlay.hidden = true; }, 180);
      drawAnimationRunning = false;
      renderControls();
      onComplete();
    }, duration);
    return true;
  }

  function showDrawPopup(number, replayInfo) {
    if (!number || !state.popupEnabled) return;
    var popup = document.getElementById("draw-popup");
    placeOverlayInFullscreen(popup);
    var progress = document.getElementById("popup-progress-bar");
    var seconds = replayInfo && replayInfo.seconds ? Number(replayInfo.seconds) : state.popupSeconds;
    window.clearTimeout(popupTimer);
    document.getElementById("popup-letter").textContent = "BINGO".charAt(getGroup(number) - 1);
    document.getElementById("popup-number").textContent = number;
    document.querySelector(".draw-popup-ball").className = "draw-popup-ball popup-group-" + getGroup(number);
    var kicker = document.querySelector(".draw-popup-kicker");
    kicker.textContent = replayInfo ? "REPETINDO BOLA SORTEADA" : "BOLA SORTEADA";
    kicker.classList.toggle("is-replay", Boolean(replayInfo));
    document.getElementById("popup-ball-name").textContent = getBallName(number);
    document.getElementById("popup-duration-label").textContent = replayInfo && replayInfo.total > 1
      ? "Repetição " + replayInfo.index + " de " + replayInfo.total
      : "Esta chamada fechará em " + seconds + (seconds === 1 ? " segundo" : " segundos");
    popup.setAttribute("aria-label", (replayInfo ? "Repetindo bola sorteada: " : "Bola sorteada: ") + getBallName(number));
    popup.hidden = false;
    popup.classList.remove("show");
    progress.style.transition = "none";
    progress.style.width = "100%";
    window.requestAnimationFrame(function () {
      popup.classList.add("show");
      window.requestAnimationFrame(function () {
        progress.style.transition = "width " + seconds + "s linear";
        progress.style.width = "0%";
      });
    });
    popupTimer = window.setTimeout(hideDrawPopup, seconds * 1000);
  }

  function hideDrawPopup() {
    var popup = document.getElementById("draw-popup");
    window.clearTimeout(popupTimer);
    popup.classList.remove("show");
    window.setTimeout(function () {
      if (!popup.classList.contains("show")) {
        popup.hidden = true;
        restoreOverlayToBody(popup);
      }
    }, 220);
  }

  function placeOverlayInFullscreen(overlay) {
    if (document.fullscreenElement && !document.fullscreenElement.contains(overlay)) {
      overlay.setAttribute("data-restore-to-body", "true");
      document.fullscreenElement.appendChild(overlay);
    }
  }

  function restoreOverlayToBody(overlay) {
    if (overlay.getAttribute("data-restore-to-body") === "true") {
      overlay.removeAttribute("data-restore-to-body");
      document.body.appendChild(overlay);
    }
  }

  function createConfetti() {
    var layer = document.getElementById("confetti-layer");
    var colors = ["#f2b84b", "#10a665", "#3c83d4", "#e65b5b", "#8864c8", "#e88a45", "#ffffff"];
    layer.innerHTML = "";
    for (var index = 0; index < 110; index += 1) {
      var piece = document.createElement("i");
      piece.className = "confetti-piece confetti-size-" + (index % 3) + (index % 7 === 0 ? " is-round" : "");
      piece.style.left = Math.round(Math.random() * 100) + "%";
      piece.style.backgroundColor = colors[index % colors.length];
      piece.style.animationDelay = (Math.random() * 1.4).toFixed(2) + "s";
      piece.style.animationDuration = (3.4 + Math.random() * 2.5).toFixed(2) + "s";
      layer.appendChild(piece);
    }
  }

  function speakWinner(name, prizeLabel) {
    if (!state.speechEnabled || document.visibilityState === "hidden" || !("speechSynthesis" in window)) return;
    try {
      var phrase = new SpeechSynthesisUtterance("Temos um vencedor de " + prizeLabel + ". " + name + ". Parabéns!");
      phrase.lang = "pt-BR";
      phrase.rate = .86;
      var voices = window.speechSynthesis.getVoices();
      var portugueseVoice = voices.filter(function (voice) { return /^pt[-_]/i.test(voice.lang); })[0];
      if (portugueseVoice) phrase.voice = portugueseVoice;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(phrase);
    } catch (error) { /* A celebração visual continua sem a voz. */ }
  }

  function showWinnerCelebration(name, prizeLabel) {
    if (!name) return;
    var overlay = document.getElementById("winner-celebration");
    placeOverlayInFullscreen(overlay);
    window.clearTimeout(celebrationTimer);
    hideDrawPopup();
    stopReplay(false);
    document.getElementById("winner-celebration-name").textContent = name;
    document.getElementById("winner-celebration-prize").textContent = prizeLabel;
    overlay.setAttribute("aria-label", "Temos um vencedor de " + prizeLabel + ": " + name);
    createConfetti();
    overlay.hidden = false;
    overlay.classList.remove("show");
    document.body.classList.add("celebration-open");
    window.requestAnimationFrame(function () { overlay.classList.add("show"); });
    speakWinner(name, prizeLabel);
    celebrationTimer = window.setTimeout(hideWinnerCelebration, 7000);
  }

  function hideWinnerCelebration() {
    var overlay = document.getElementById("winner-celebration");
    window.clearTimeout(celebrationTimer);
    overlay.classList.remove("show");
    document.body.classList.remove("celebration-open");
    window.setTimeout(function () {
      if (!overlay.classList.contains("show")) {
        overlay.hidden = true;
        document.getElementById("confetti-layer").innerHTML = "";
        restoreOverlayToBody(overlay);
      }
    }, 260);
  }

  function celebrateWinner(event) {
    event.preventDefault();
    var input = document.getElementById("winner-name-input");
    var typeInput = document.getElementById("winner-type-input");
    var name = input.value.trim().slice(0, 70);
    if (!name) {
      if (input.reportValidity) input.reportValidity();
      else input.focus();
      return;
    }
    var winnerType = Object.prototype.hasOwnProperty.call(PRIZE_LABELS, typeInput.value) ? typeInput.value : "cartela-cheia";
    var winnerLabel = getPrizeLabelForType(winnerType, state.customPrize);
    if (autoRunning) stopAutomatic(true);
    stopReplay(false);
    var winnerId = String(Date.now()) + "-" + Math.random().toString(36).slice(2, 8);
    state.winners.push({ id: winnerId, name: name, type: winnerType, label: winnerLabel });
    state.winnerName = name;
    state.celebrationId = winnerId;
    selectedWinnerType = winnerType;
    saveState(name + " foi anunciado como vencedor de " + winnerLabel + "!");
    input.value = "";
    showWinnerCelebration(name, winnerLabel);
  }

  function speakDrawnBall(number, force) {
    if (!number || (!state.speechEnabled && !force) || document.visibilityState === "hidden" || !("speechSynthesis" in window)) return false;
    try {
      var letter = "BINGO".charAt(getGroup(number) - 1);
      var phrase = new SpeechSynthesisUtterance("Letra " + letter + ". Número " + number + ".");
      phrase.lang = "pt-BR";
      phrase.rate = 0.82;
      phrase.pitch = 1;
      phrase.volume = 1;
      var voices = window.speechSynthesis.getVoices();
      var portugueseVoice = voices.filter(function (voice) { return /^pt[-_]/i.test(voice.lang); })[0];
      if (portugueseVoice) phrase.voice = portugueseVoice;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(phrase);
      return true;
    } catch (error) {
      return false;
    }
  }

  function broadcastReplay(number, index, total, seconds) {
    var eventData = { type: "replay", number: number, index: index, total: total, seconds: seconds, timestamp: Date.now() };
    try {
      if (channel) channel.postMessage(eventData);
      else localStorage.setItem(REPLAY_KEY, JSON.stringify(eventData));
    } catch (error) { /* A repetição continua na aba atual. */ }
  }

  function presentRepeatedBall(number, index, total, remote, seconds) {
    var replayInfo = { index: index || 1, total: total || 1, seconds: Number(seconds) || state.popupSeconds };
    showDrawPopup(number, replayInfo);
    speakDrawnBall(number);
    playBallSound();
    if (!remote) {
      broadcastReplay(number, replayInfo.index, replayInfo.total, replayInfo.seconds);
      showToast("Repetindo " + getBallName(number) + ".");
    }
  }

  function stopReplay(showMessage) {
    window.clearTimeout(replayTimer);
    replayTimer = null;
    if (!replayRunning) return;
    replayRunning = false;
    renderControls();
    if (showMessage) showToast("Repetição interrompida.");
  }

  function repeatLastBall() {
    if (!state.lastDrawn) return;
    if (autoRunning) stopAutomatic(true);
    stopReplay(false);
    presentRepeatedBall(state.lastDrawn, 1, 1, false, state.popupSeconds);
  }

  function repeatAllBalls() {
    if (replayRunning) {
      stopReplay(true);
      hideDrawPopup();
      return;
    }
    if (!state.drawn.length) return;
    if (autoRunning) stopAutomatic(true);
    var queue = state.drawn.slice();
    var replaySeconds = state.popupSeconds;
    var index = 0;
    replayRunning = true;
    renderControls();
    showToast("Repetindo " + queue.length + (queue.length === 1 ? " bola sorteada." : " bolas sorteadas."));

    function nextReplay() {
      if (!replayRunning || index >= queue.length) {
        var completed = replayRunning;
        stopReplay(false);
        if (completed) showToast("Repetição de todas as bolas concluída.");
        return;
      }
      presentRepeatedBall(queue[index], index + 1, queue.length, false, replaySeconds);
      index += 1;
      replayTimer = window.setTimeout(nextReplay, Math.max(1400, replaySeconds * 1000 + 250));
    }

    nextReplay();
  }

  function renderCancelBallGrid() {
    var container = document.getElementById("cancel-ball-grid");
    if (selectedCancelBall && state.drawn.indexOf(selectedCancelBall) < 0) selectedCancelBall = null;
    container.innerHTML = "";
    state.drawn.slice().reverse().forEach(function (number) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "cancel-ball-option" + (selectedCancelBall === number ? " is-selected" : "");
      button.setAttribute("data-number", number);
      button.setAttribute("aria-label", "Selecionar " + getBallName(number) + " para cancelamento");
      button.appendChild(createBall(number, false));
      var label = document.createElement("strong");
      label.textContent = getBallName(number);
      button.appendChild(label);
      button.addEventListener("click", function () {
        selectedCancelBall = number;
        renderCancelBallGrid();
        document.getElementById("cancel-ball-confirm").disabled = false;
      });
      container.appendChild(button);
    });
    document.getElementById("cancel-ball-confirm").disabled = !selectedCancelBall;
  }

  function openCancelBallModal() {
    if (!state.drawn.length) return;
    if (autoRunning) stopAutomatic(true);
    stopReplay(false);
    hideDrawPopup();
    selectedCancelBall = null;
    renderCancelBallGrid();
    document.getElementById("cancel-ball-confirm").disabled = true;
    document.getElementById("cancel-ball-modal").hidden = false;
    document.getElementById("cancel-ball-close").focus();
  }

  function closeCancelBallModal() {
    document.getElementById("cancel-ball-modal").hidden = true;
    selectedCancelBall = null;
  }

  function confirmCancelBall() {
    if (!selectedCancelBall || state.drawn.indexOf(selectedCancelBall) < 0) return;
    var cancelledName = getBallName(selectedCancelBall);
    state.drawn = state.drawn.filter(function (number) { return number !== selectedCancelBall; });
    state.lastDrawn = state.drawn.length ? state.drawn[state.drawn.length - 1] : null;
    if (!state.drawn.length) state.status = "aguardando";
    else if (state.status === "finalizado") state.status = "pausado";
    closeCancelBallModal();
    saveState(cancelledName + " foi cancelada e está disponível novamente.");
  }

  function getPrizeLabelForType(type, customPrize) {
    return type === "personalizada" && customPrize ? customPrize : (PRIZE_LABELS[type] || PRIZE_LABELS["cartela-cheia"]);
  }

  function getPrizeLabel() {
    return getPrizeLabelForType(state.prizeType, state.customPrize);
  }

  function getGroup(number) {
    return Math.min(5, Math.ceil(number / (state.totalBalls / 5)));
  }

  function getBallName(number) {
    if (!number) return "—";
    return "BINGO".charAt(getGroup(number) - 1) + "-" + number;
  }

  function createBall(number, large) {
    var ball = document.createElement("span");
    ball.className = "ball ball-group-" + getGroup(number) + (large ? " ball-large" : " ball-small");
    ball.setAttribute("aria-label", "Bola " + getBallName(number));
    var letter = document.createElement("small");
    letter.textContent = "BINGO".charAt(getGroup(number) - 1);
    var value = document.createElement("strong");
    value.textContent = number;
    ball.appendChild(letter);
    ball.appendChild(value);
    return ball;
  }

  function createBoard(containerId, selectable) {
    var container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = "";
    for (var number = 1; number <= state.totalBalls; number += 1) {
      var drawn = state.drawn.indexOf(number) >= 0;
      var cell = document.createElement(selectable ? "button" : "span");
      cell.className = "number-cell number-group-" + getGroup(number) + (drawn ? " is-drawn" : "") + (selectedManualBall === number ? " is-selected" : "");
      cell.textContent = number;
      cell.setAttribute("aria-label", "Bola " + number + (drawn ? ", já lançada" : selectable ? ", disponível para selecionar" : ", disponível"));
      if (selectable) {
        cell.type = "button";
        cell.disabled = drawn;
        cell.setAttribute("data-number", number);
        cell.addEventListener("click", selectManualBall);
      }
      container.appendChild(cell);
    }
  }

  function renderHistory(containerId, amount, detailed) {
    var container = document.getElementById(containerId);
    var recent = state.drawn.slice().reverse().slice(0, amount);
    container.innerHTML = "";
    if (!recent.length) {
      var empty = document.createElement("p");
      empty.className = "empty-message";
      empty.textContent = detailed ? "As bolas aparecerão aqui assim que o sorteio começar." : "Nenhuma bola sorteada";
      container.appendChild(empty);
      return;
    }
    recent.forEach(function (number, index) {
      if (!detailed) {
        container.appendChild(createBall(number, false));
        return;
      }
      var item = document.createElement("div");
      item.className = "recent-item";
      var text = document.createElement("span");
      text.className = "recent-copy";
      var name = document.createElement("strong");
      name.textContent = getBallName(number);
      var caption = document.createElement("small");
      caption.textContent = index === 0 ? "Última bola" : (index + 1) + "ª mais recente";
      text.appendChild(name);
      text.appendChild(caption);
      item.appendChild(createBall(number, false));
      item.appendChild(text);
      container.appendChild(item);
    });
  }

  function renderCurrentBall(containerId) {
    var container = document.getElementById(containerId);
    container.innerHTML = "";
    if (state.lastDrawn) {
      container.className = "current-ball-container";
      container.appendChild(createBall(state.lastDrawn, true));
    } else {
      container.className = containerId === "server-current-ball" ? "ball-placeholder large-placeholder" : "ball-placeholder";
      container.textContent = "?";
      container.setAttribute("aria-label", "Nenhuma bola sorteada");
    }
  }

  function setStatusElement(id) {
    var element = document.getElementById(id);
    element.textContent = STATUS_LABELS[state.status];
    element.className = "status status-" + state.status;
  }

  function renderBindings() {
    var bindings = {
      gameName: state.gameName,
      totalBalls: state.totalBalls,
      roomCode: state.roomCode,
      drawnCount: state.drawn.length,
      availableCount: state.totalBalls - state.drawn.length,
      prizeLabel: getPrizeLabel(),
      drawAnimationSettingLabel: state.drawAnimationEnabled ? "Ativada" : "Desativada",
      popupSeconds: state.popupSeconds,
      popupSettingLabel: state.popupEnabled ? state.popupSeconds + (state.popupSeconds === 1 ? " segundo" : " segundos") : "Desativado",
      speechSettingLabel: state.speechEnabled ? "Ativada" : "Desativada",
      winnerCountDisplay: state.winners.length ? state.winners.length + (state.winners.length === 1 ? " registrado" : " registrados") : "Nenhum",
      winnersClientSettingLabel: state.showWinnersOnClient ? "Exibidos" : "Ocultos",
      lastBallName: getBallName(state.lastDrawn)
    };
    Object.keys(bindings).forEach(function (key) {
      var nodes = document.querySelectorAll("[data-bind='" + key + "']");
      Array.prototype.forEach.call(nodes, function (node) { node.textContent = bindings[key]; });
    });
  }

  function renderForms() {
    document.getElementById("game-name-input").value = state.gameName;
    document.getElementById("room-code-input").value = state.roomCode;
    document.getElementById("total-balls-input").value = String(state.totalBalls);
    document.getElementById("interval-input").value = String(state.intervalSeconds);
    document.getElementById("draw-animation-enabled-input").checked = state.drawAnimationEnabled;
    document.getElementById("popup-enabled-input").checked = state.popupEnabled;
    document.getElementById("popup-seconds-input").value = String(state.popupSeconds);
    document.getElementById("speech-enabled-input").checked = state.speechEnabled;
    document.getElementById("show-winners-client-input").checked = state.showWinnersOnClient;
    updatePopupDurationControl();
    updateSpeechControl();
    document.getElementById("server-interval").value = String(state.intervalSeconds);
    document.getElementById("custom-prize-input").value = state.customPrize;
    var winnerTypeInput = document.getElementById("winner-type-input");
    var customWinnerOption = winnerTypeInput.querySelector("option[value='personalizada']");
    customWinnerOption.textContent = state.customPrize || "Personalizada";
    winnerTypeInput.value = Object.prototype.hasOwnProperty.call(PRIZE_LABELS, selectedWinnerType) ? selectedWinnerType : state.prizeType;
    var radios = document.querySelectorAll("input[name='prize']");
    Array.prototype.forEach.call(radios, function (radio) {
      radio.checked = radio.value === state.prizeType;
      radio.parentElement.classList.toggle("checked-option", radio.checked);
    });
    document.getElementById("custom-prize-field").classList.toggle("hidden", state.prizeType !== "personalizada");
  }

  function createWinnerRecord(winner, removable) {
    var item = document.createElement("div");
    item.className = "winner-record";
    var text = document.createElement("span");
    var name = document.createElement("strong");
    var type = document.createElement("small");
    name.textContent = winner.name;
    type.textContent = winner.label;
    text.appendChild(name);
    text.appendChild(type);
    item.appendChild(text);
    if (removable) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "winner-remove-button";
      button.textContent = "Remover";
      button.setAttribute("aria-label", "Remover " + winner.name + " dos vencedores de " + winner.label);
      button.addEventListener("click", function () { removeWinner(winner.id); });
      item.appendChild(button);
    }
    return item;
  }

  function renderWinnerList(containerId, removable) {
    var container = document.getElementById(containerId);
    container.innerHTML = "";
    state.winners.forEach(function (winner) { container.appendChild(createWinnerRecord(winner, removable)); });
  }

  function removeWinner(winnerId) {
    var removed = null;
    state.winners = state.winners.filter(function (winner) {
      if (winner.id === winnerId) removed = winner;
      return winner.id !== winnerId;
    });
    if (!removed) return;
    state.winnerName = state.winners.length ? state.winners[state.winners.length - 1].name : "";
    if (state.celebrationId === winnerId) state.celebrationId = "";
    saveState(removed.name + " foi removido da lista de vencedores.");
  }

  function renderWinner() {
    var hasWinner = state.winners.length > 0;
    var dashboardBanner = document.getElementById("dashboard-winner-banner");
    var clientBanner = document.getElementById("client-winner-banner");
    dashboardBanner.hidden = !hasWinner;
    clientBanner.hidden = !hasWinner || !state.showWinnersOnClient;
    if (!state.showWinnersOnClient && isClientView() && !document.getElementById("winner-celebration").hidden) hideWinnerCelebration();
    document.getElementById("dashboard-winner-count").textContent = state.winners.length === 1 ? "1 VENCEDOR DA RODADA" : state.winners.length + " VENCEDORES DA RODADA";
    document.getElementById("client-winner-count").textContent = state.winners.length === 1 ? "1 VENCEDOR DA RODADA" : state.winners.length + " VENCEDORES DA RODADA";
    document.getElementById("winner-current-label").textContent = hasWinner ? state.winners.length + (state.winners.length === 1 ? " vencedor anunciado" : " vencedores anunciados") : "Nenhum vencedor anunciado";
    document.getElementById("winner-records").hidden = !hasWinner;
    renderWinnerList("dashboard-winner-list", false);
    renderWinnerList("client-winner-list", false);
    renderWinnerList("winner-records", true);
  }

  function renderControls() {
    var noHistory = state.drawn.length === 0;
    var finished = state.status === "finalizado";
    document.getElementById("undo-button").disabled = noHistory;
    document.getElementById("draw-button").disabled = finished || state.drawn.length >= state.totalBalls;
    document.getElementById("manual-submit").disabled = !selectedManualBall || finished || replayRunning || drawAnimationRunning;
    document.getElementById("repeat-last-button").disabled = noHistory || replayRunning;
    document.getElementById("repeat-all-button").disabled = noHistory;
    document.getElementById("cancel-ball-button").disabled = noHistory;
    document.getElementById("repeat-all-button").textContent = replayRunning ? "Parar repetição" : "Repetir todas";
    document.getElementById("manual-selected-label").textContent = selectedManualBall ? "Bola " + getBallName(selectedManualBall) : "Nenhuma selecionada";
    document.getElementById("pause-button").textContent = state.status === "pausado" ? "Retomar rodada" : "Pausar rodada";
    document.getElementById("finish-button").disabled = noHistory || finished;
    document.getElementById("last-ball-helper").textContent = state.lastDrawn ? "Última bola lançada" : "Aguardando sorteio";
    document.getElementById("client-ball-helper").textContent = state.lastDrawn ? "Confira sua cartela" : "O sorteio começará em breve";
    setAutoUi();
  }

  function render() {
    renderBindings();
    setStatusElement("dashboard-status");
    setStatusElement("client-status");
    createBoard("dashboard-board", false);
    createBoard("client-board", false);
    createBoard("manual-board", true);
    renderHistory("dashboard-history", 5, true);
    renderHistory("client-history", 8, false);
    renderHistory("server-history", 7, false);
    renderCurrentBall("client-current-ball");
    renderCurrentBall("server-current-ball");
    renderWinner();
    if (!document.getElementById("cancel-ball-modal").hidden) renderCancelBallGrid();
    renderForms();
    renderControls();
  }

  function openTab(tabName, updateHash) {
    var target = document.getElementById(tabName);
    if (!target) tabName = "painel";
    Array.prototype.forEach.call(document.querySelectorAll(".tab-page"), function (section) {
      section.classList.toggle("active", section.id === tabName);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".nav-button"), function (button) {
      button.classList.toggle("active", button.getAttribute("data-tab-target") === tabName);
    });
    if (updateHash) history.replaceState(null, "", "#" + tabName);
    if (tabName === "cliente" && !state.showWinnersOnClient && !document.getElementById("winner-celebration").hidden) hideWinnerCelebration();
    window.scrollTo(0, 0);
  }

  function selectManualBall(event) {
    selectedManualBall = Number(event.currentTarget.getAttribute("data-number"));
    createBoard("manual-board", true);
    renderControls();
  }

  function playBallSound() {
    try {
      var AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      var context = new AudioContext();
      var oscillator = context.createOscillator();
      var gain = context.createGain();
      oscillator.frequency.value = 740;
      gain.gain.setValueAtTime(.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(.12, context.currentTime + .02);
      gain.gain.exponentialRampToValueAtTime(.0001, context.currentTime + .18);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + .2);
    } catch (error) { /* Som opcional. */ }
  }

  function launchNumber(number, message) {
    if (replayRunning) stopReplay(false);
    number = Number(number);
    if (!Number.isInteger(number) || number < 1 || number > state.totalBalls) {
      showToast("Selecione uma bola válida.", true);
      return false;
    }
    if (state.drawn.indexOf(number) >= 0) {
      showToast("Esta bola já foi lançada.", true);
      return false;
    }
    state.drawn.push(number);
    state.lastDrawn = number;
    state.status = "em-andamento";
    selectedManualBall = null;
    saveState(message || (getBallName(number) + " sorteada!"));
    showDrawPopup(number);
    speakDrawnBall(number);
    playBallSound();
    return true;
  }

  function drawNext(silent) {
    var available = [];
    for (var number = 1; number <= state.totalBalls; number += 1) {
      if (state.drawn.indexOf(number) < 0) available.push(number);
    }
    if (!available.length) {
      stopAutomatic(false);
      state.status = "finalizado";
      saveState("Todas as bolas foram sorteadas.");
      return false;
    }
    var chosen = available[Math.floor(Math.random() * available.length)];
    if (drawAnimationRunning) return true;
    return runDrawAnimation(function () { launchNumber(chosen, silent ? "" : undefined); });
  }

  function setAutoUi() {
    var button = document.getElementById("auto-button");
    var badge = document.getElementById("automatic-badge");
    var label = document.getElementById("server-mode-label");
    button.textContent = autoRunning ? "Parar automático" : "Iniciar automático";
    badge.textContent = autoRunning ? "AUTOMÁTICO" : "MANUAL";
    badge.classList.toggle("is-auto", autoRunning);
    label.textContent = autoRunning ? "Automático" : "Manual";
    document.getElementById("server-interval").disabled = autoRunning;
    document.getElementById("draw-button").disabled = autoRunning || replayRunning || drawAnimationRunning || state.status === "finalizado" || state.drawn.length >= state.totalBalls;
    document.getElementById("auto-button").disabled = replayRunning || (!autoRunning && drawAnimationRunning) || state.status === "finalizado" || state.drawn.length >= state.totalBalls;
    document.getElementById("auto-countdown").textContent = autoRunning ? "Próxima bola em " + secondsToNext + "s" : "Pronto para iniciar";
  }

  function startAutomatic() {
    if (state.drawn.length >= state.totalBalls || state.status === "finalizado") {
      showToast("Não há bolas disponíveis para sortear.", true);
      return;
    }
    stopReplay(false);
    autoRunning = true;
    state.drawMode = "automatico";
    state.status = "em-andamento";
    secondsToNext = state.intervalSeconds;
    saveState("Sorteio automático iniciado.");
    drawNext(true);
    autoTimer = window.setInterval(function () {
      if (!drawNext(true)) stopAutomatic(false);
      secondsToNext = state.intervalSeconds;
      setAutoUi();
    }, state.intervalSeconds * 1000);
    countdownTimer = window.setInterval(function () {
      secondsToNext = Math.max(1, secondsToNext - 1);
      setAutoUi();
    }, 1000);
    setAutoUi();
  }

  function stopAutomatic(pauseRound) {
    window.clearInterval(autoTimer);
    window.clearInterval(countdownTimer);
    autoTimer = null;
    countdownTimer = null;
    if (!autoRunning) return;
    autoRunning = false;
    state.drawMode = "manual";
    if (pauseRound && state.status !== "finalizado") state.status = "pausado";
    saveState(pauseRound ? "Sorteio automático pausado." : "");
    setAutoUi();
  }

  function openResetModal() {
    if (autoRunning) stopAutomatic(true);
    document.getElementById("confirm-modal").hidden = false;
    document.getElementById("modal-cancel").focus();
  }

  function closeResetModal() {
    document.getElementById("confirm-modal").hidden = true;
  }

  function resetRound() {
    stopAutomatic(false);
    stopReplay(false);
    window.clearTimeout(popupTimer);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    document.getElementById("draw-popup").hidden = true;
    document.getElementById("draw-popup").classList.remove("show");
    state.drawn = [];
    state.lastDrawn = null;
    state.status = "aguardando";
    state.drawMode = "manual";
    state.winnerName = "";
    state.winners = [];
    state.celebrationId = "";
    selectedManualBall = null;
    closeResetModal();
    saveState("Nova rodada iniciada. O histórico foi limpo.");
  }

  function saveSettings(event) {
    event.preventDefault();
    var totalBalls = Number(document.getElementById("total-balls-input").value) === 90 ? 90 : 75;
    var selectedPrize = document.querySelector("input[name='prize']:checked");
    state.gameName = document.getElementById("game-name-input").value.trim() || DEFAULT_STATE.gameName;
    state.roomCode = document.getElementById("room-code-input").value.trim() || DEFAULT_STATE.roomCode;
    state.prizeType = selectedPrize ? selectedPrize.value : "cartela-cheia";
    selectedWinnerType = state.prizeType;
    state.customPrize = document.getElementById("custom-prize-input").value.trim();
    state.intervalSeconds = Number(document.getElementById("interval-input").value) || 5;
    state.drawAnimationEnabled = document.getElementById("draw-animation-enabled-input").checked;
    state.popupEnabled = document.getElementById("popup-enabled-input").checked;
    state.popupSeconds = Number(document.getElementById("popup-seconds-input").value) || 4;
    state.speechEnabled = document.getElementById("speech-enabled-input").checked;
    state.showWinnersOnClient = document.getElementById("show-winners-client-input").checked;
    state.totalBalls = totalBalls;
    state.drawn = state.drawn.filter(function (number) { return number <= totalBalls; });
    state.lastDrawn = state.drawn.length ? state.drawn[state.drawn.length - 1] : null;
    document.getElementById("save-state").textContent = "Salvo agora";
    saveState("Configurações atualizadas com sucesso.");
  }

  function exportBackup() {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "backup-bingo-facil.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast("Backup exportado.");
  }

  function importBackup(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        state = sanitizeState(JSON.parse(String(reader.result)));
        state.celebrationId = "";
        selectedWinnerType = state.prizeType;
        stopAutomatic(false);
        selectedManualBall = null;
        saveState("Backup importado com sucesso.");
      } catch (error) {
        showToast("O arquivo selecionado não é um backup válido.", true);
      }
      event.target.value = "";
    };
    reader.readAsText(file);
  }

  function toggleFullscreen() {
    var page = document.getElementById("cliente");
    if (!document.fullscreenElement && page.requestFullscreen) {
      page.requestFullscreen().catch(function () { showToast("A tela cheia não está disponível neste navegador.", true); });
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }

  function updatePopupDurationControl() {
    var enabled = document.getElementById("popup-enabled-input").checked;
    var range = document.getElementById("popup-seconds-input");
    var seconds = Number(range.value) || 4;
    document.getElementById("popup-seconds-output").textContent = seconds + (seconds === 1 ? " segundo" : " segundos");
    document.getElementById("popup-duration-control").classList.toggle("is-disabled", !enabled);
    range.disabled = !enabled;
    document.getElementById("popup-minus-button").disabled = !enabled || seconds <= Number(range.min);
    document.getElementById("popup-plus-button").disabled = !enabled || seconds >= Number(range.max);
  }

  function stepPopupDuration(amount) {
    var range = document.getElementById("popup-seconds-input");
    var next = Math.max(Number(range.min), Math.min(Number(range.max), Number(range.value) + amount));
    range.value = String(next);
    updatePopupDurationControl();
    state.popupSeconds = next;
    saveState("", true);
  }

  function savePopupActivation() {
    state.popupEnabled = document.getElementById("popup-enabled-input").checked;
    saveState("", true);
  }

  function saveDrawAnimationActivation() {
    state.drawAnimationEnabled = document.getElementById("draw-animation-enabled-input").checked;
    saveState(state.drawAnimationEnabled ? "Animação da manivela ativada." : "Animação da manivela desativada.");
  }

  function savePopupDuration() {
    state.popupSeconds = Number(document.getElementById("popup-seconds-input").value) || 4;
    saveState("Tempo do pop-up salvo: " + state.popupSeconds + (state.popupSeconds === 1 ? " segundo." : " segundos."));
  }

  function updateSpeechControl() {
    document.getElementById("speech-test-button").disabled = !document.getElementById("speech-enabled-input").checked;
  }

  function saveSpeechActivation() {
    state.speechEnabled = document.getElementById("speech-enabled-input").checked;
    saveState("", true);
  }

  function saveWinnersClientVisibility() {
    state.showWinnersOnClient = document.getElementById("show-winners-client-input").checked;
    saveState(state.showWinnersOnClient ? "Ganhadores serão exibidos no Cliente." : "Ganhadores foram ocultados no Cliente.");
  }

  function syncPrizeType(type, message) {
    if (!Object.prototype.hasOwnProperty.call(PRIZE_LABELS, type)) return;
    state.prizeType = type;
    selectedWinnerType = type;
    state.customPrize = document.getElementById("custom-prize-input").value.trim();
    saveState(message || ("Modalidade alterada para " + getPrizeLabel() + "."));
  }

  function scheduleCustomPrizeSync() {
    window.clearTimeout(prizeSaveTimer);
    prizeSaveTimer = window.setTimeout(function () {
      state.customPrize = document.getElementById("custom-prize-input").value.trim();
      saveState("", true);
    }, 250);
  }

  function testNarration() {
    if (!document.getElementById("speech-enabled-input").checked) {
      showToast("Ative a narração por voz antes de testar.", true);
      return;
    }
    if (speakDrawnBall(7, true)) showToast("Reproduzindo: Letra B, número 7.");
    else showToast("A narração não está disponível neste navegador.", true);
  }

  Array.prototype.forEach.call(document.querySelectorAll("[data-tab-target]"), function (button) {
    button.addEventListener("click", function () { openTab(button.getAttribute("data-tab-target"), true); });
  });
  Array.prototype.forEach.call(document.querySelectorAll("input[name='prize']"), function (radio) {
    radio.addEventListener("change", function () {
      selectedWinnerType = radio.value;
      document.getElementById("custom-prize-field").classList.toggle("hidden", radio.value !== "personalizada");
      Array.prototype.forEach.call(document.querySelectorAll(".prize-options label"), function (label) {
        label.classList.toggle("checked-option", label.querySelector("input").checked);
      });
      syncPrizeType(radio.value, "Modalidade atualizada no painel do Cliente.");
    });
  });

  document.getElementById("draw-button").addEventListener("click", function () { drawNext(false); });
  document.getElementById("manual-submit").addEventListener("click", function () {
    if (selectedManualBall && !drawAnimationRunning) {
      var number = selectedManualBall;
      runDrawAnimation(function () { launchNumber(number, "Bola lançada manualmente."); });
    }
  });
  document.getElementById("auto-button").addEventListener("click", function () { autoRunning ? stopAutomatic(true) : startAutomatic(); });
  document.getElementById("server-interval").addEventListener("change", function (event) {
    state.intervalSeconds = Number(event.target.value) || 5;
    saveState("Intervalo automático atualizado.");
  });
  document.getElementById("repeat-last-button").addEventListener("click", repeatLastBall);
  document.getElementById("repeat-all-button").addEventListener("click", repeatAllBalls);
  document.getElementById("cancel-ball-button").addEventListener("click", openCancelBallModal);
  document.getElementById("undo-button").addEventListener("click", function () {
    if (!state.drawn.length) return;
    if (autoRunning) stopAutomatic(true);
    stopReplay(false);
    var removed = state.drawn.pop();
    state.lastDrawn = state.drawn.length ? state.drawn[state.drawn.length - 1] : null;
    if (!state.drawn.length) state.status = "aguardando";
    saveState("Bola " + getBallName(removed) + " removida do histórico.");
  });
  document.getElementById("pause-button").addEventListener("click", function () {
    if (autoRunning) {
      stopAutomatic(true);
      return;
    }
    state.status = state.status === "pausado" ? "em-andamento" : "pausado";
    saveState(state.status === "pausado" ? "Rodada pausada." : "Rodada retomada.");
  });
  document.getElementById("finish-button").addEventListener("click", function () {
    stopAutomatic(false);
    stopReplay(false);
    state.status = "finalizado";
    state.drawMode = "manual";
    saveState("Bingo finalizado.");
  });
  document.getElementById("reset-button").addEventListener("click", openResetModal);
  document.getElementById("modal-cancel").addEventListener("click", closeResetModal);
  document.getElementById("modal-confirm").addEventListener("click", resetRound);
  document.getElementById("confirm-modal").addEventListener("click", function (event) { if (event.target.id === "confirm-modal") closeResetModal(); });
  document.getElementById("cancel-ball-close").addEventListener("click", closeCancelBallModal);
  document.getElementById("cancel-ball-confirm").addEventListener("click", confirmCancelBall);
  document.getElementById("cancel-ball-modal").addEventListener("click", function (event) { if (event.target.id === "cancel-ball-modal") closeCancelBallModal(); });
  document.getElementById("winner-form").addEventListener("submit", celebrateWinner);
  document.getElementById("winner-type-input").addEventListener("change", function (event) {
    syncPrizeType(event.target.value, "Modalidade atualizada no painel do Cliente.");
  });
  document.getElementById("winner-celebration-close").addEventListener("click", hideWinnerCelebration);
  document.getElementById("winner-celebration").addEventListener("click", function (event) { if (event.target.id === "winner-celebration") hideWinnerCelebration(); });
  document.getElementById("settings-form").addEventListener("submit", saveSettings);
  document.getElementById("export-button").addEventListener("click", exportBackup);
  document.getElementById("import-input").addEventListener("change", importBackup);
  document.getElementById("fullscreen-button").addEventListener("click", toggleFullscreen);
  document.getElementById("popup-close-button").addEventListener("click", hideDrawPopup);
  document.getElementById("draw-animation-enabled-input").addEventListener("change", saveDrawAnimationActivation);
  document.getElementById("popup-enabled-input").addEventListener("change", savePopupActivation);
  document.getElementById("speech-enabled-input").addEventListener("change", saveSpeechActivation);
  document.getElementById("show-winners-client-input").addEventListener("change", saveWinnersClientVisibility);
  document.getElementById("custom-prize-input").addEventListener("input", scheduleCustomPrizeSync);
  document.getElementById("speech-test-button").addEventListener("click", testNarration);
  document.getElementById("popup-seconds-input").addEventListener("input", updatePopupDurationControl);
  document.getElementById("popup-seconds-input").addEventListener("change", savePopupDuration);
  document.getElementById("popup-minus-button").addEventListener("click", function () { stepPopupDuration(-1); });
  document.getElementById("popup-plus-button").addEventListener("click", function () { stepPopupDuration(1); });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !document.getElementById("winner-celebration").hidden) hideWinnerCelebration();
    else if (event.key === "Escape" && !document.getElementById("confirm-modal").hidden) closeResetModal();
    else if (event.key === "Escape" && !document.getElementById("cancel-ball-modal").hidden) closeCancelBallModal();
    else if (event.key === "Escape" && !document.getElementById("draw-popup").hidden) hideDrawPopup();
  });
  window.addEventListener("storage", function (event) {
    if (event.key === STORAGE_KEY && event.newValue) {
      try { receiveState(JSON.parse(event.newValue)); } catch (error) { /* Ignora estado inválido. */ }
    } else if (event.key === REPLAY_KEY && event.newValue) {
      try {
        var replayEvent = JSON.parse(event.newValue);
        presentRepeatedBall(Number(replayEvent.number), Number(replayEvent.index), Number(replayEvent.total), true, Number(replayEvent.seconds));
      } catch (error) { /* Ignora repetição inválida. */ }
    }
  });
  if (channel) channel.addEventListener("message", function (event) {
    if (event.data && event.data.type === "replay") {
      presentRepeatedBall(Number(event.data.number), Number(event.data.index), Number(event.data.total), true, Number(event.data.seconds));
    } else {
      receiveState(event.data);
    }
  });
  window.addEventListener("hashchange", function () { openTab(location.hash.replace("#", "") || "painel", false); });
  window.addEventListener("beforeunload", function () { if (autoRunning) stopAutomatic(false); });

  openTab(location.hash.replace("#", "") || "painel", false);
  render();
  if (!hasStoredState && window.fetch) {
    fetch("bingo-data.json", { cache: "no-store" })
      .then(function (response) { if (!response.ok) throw new Error("JSON inicial indisponível"); return response.json(); })
      .then(function (initialState) { state = sanitizeState(initialState); selectedWinnerType = state.prizeType; saveState("", true); })
      .catch(function () { /* Mantém a configuração padrão quando o arquivo não estiver disponível. */ });
  }
}());
