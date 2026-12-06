const MAX_ATTEMPTS = 3;
const LOCK_MS = 5 * 60 * 1000;
const FORGET_MS = 30 * 60 * 1000;

export const createLockout = ({ key, box, timer, onLock, onUnlock }) => {
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(key)) || { fails: 0, until: 0, last: 0 };
    } catch (e) {
      return { fails: 0, until: 0, last: 0 };
    }
  };

  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch (e) {
      console.error(e);
    }
  };

  const format = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };

  let state = read();
  let tick = null;

  const isLocked = () => state.until > Date.now();

  const update = () => {
    const left = state.until - Date.now();
    if (left <= 0) {
      clearInterval(tick);
      tick = null;
      state = { fails: 0, until: 0, last: 0 };
      save();
      box.hidden = true;
      onUnlock();
      return;
    }
    timer.textContent = format(left);
  };

  const start = () => {
    box.hidden = false;
    onLock();
    update();
    clearInterval(tick);
    tick = setInterval(update, 500);
  };

  if (isLocked()) start();
  else if (state.fails && Date.now() - state.last > FORGET_MS) {
    state = { fails: 0, until: 0, last: 0 };
    save();
  }

  return {
    isLocked,
    fail() {
      state.fails += 1;
      state.last = Date.now();
      if (state.fails >= MAX_ATTEMPTS) {
        state.until = Date.now() + LOCK_MS;
        save();
        start();
        return 0;
      }
      save();
      return MAX_ATTEMPTS - state.fails;
    },
    reset() {
      state = { fails: 0, until: 0, last: 0 };
      save();
    }
  };
};