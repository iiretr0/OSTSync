// The official YouTube embed, controlled with the IFrame API's messages. Extension pages may not
// load YouTube's own API script (browsers block remote code), so the messages are sent directly.
const YOUTUBE = 'https://www.youtube.com';
const PLAYING = 1;
const ENDED = 0;
const FADE_OUT_MS = 2_000; // before another part
const FADE_IN_MS = 2_500;
const STOP_MS = 800;       // when the reader stops the music, it should not linger
const STEP_MS = 50;
const PAUSED = 2;
const CUED = 5; // loaded, waiting for a click on play
const FROZEN_MS = 2_000;  // the song stands still: an ad, or loading
const STALL_MS = 30_000;  // longer than most ads
export const PLAYER_ERRORS = {
  2: 'the link is not valid',
  5: 'YouTube could not play it here',
  100: 'it is private or was removed',
  101: 'its owner does not allow embedding',
  150: 'its owner does not allow embedding',
  153: 'YouTube did not receive the Referer header (error 153)',
};
const PERMANENT_ERRORS = [2, 100, 101, 150];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Player {
  info = {};
  error = null;
  unplayable = false; // true when trying this video again cannot help
  volume = 70;
  level = 70;    // volume right now, during fades
  active = null; // the option being played, once it has faded in
  watch = null;  // timer that looks for the end of the active part
  run = 0;       // goes up on each new action, which cancels older ones
  onEnd = () => {};
  state = 'idle'; // 'fading', 'waiting' (an ad or loading, YouTube does not say which), 'playing', 'paused' or 'stalled'
  onState = () => {};
  #movedAt = 0;   // when the song's time last changed
  #lastTime = -1;
  #outMs = FADE_OUT_MS; // how long the part that plays takes to fade out

  async open(container) {
    // YouTube requires a Referer, and browsers send none from extension pages.
    // Requests come from the page's own host. In Firefox that is random for each installation, so YouTube is
    // told the extension's ID instead: only the part after the @, because the rest is not an address.
    const site = chrome.runtime.id.split('@').at(-1);
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1],
      addRules: [{
        id: 1,
        condition: { initiatorDomains: [location.hostname], requestDomains: ['www.youtube.com'], resourceTypes: ['sub_frame'] },
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: `https://${site}/` }] },
      }],
    });
    this.frame = document.createElement('iframe');
    this.frame.title = 'YouTube player';
    this.frame.allow = 'autoplay; encrypted-media; fullscreen';
    this.frame.src = `${YOUTUBE}/embed/?enablejsapi=1&playsinline=1&origin=${encodeURIComponent(location.origin)}`;
    addEventListener('message', (event) => this.#receive(event));
    container.append(this.frame);
    for (let i = 0; i < 100 && !this.ready; i++) {
      this.#post({ event: 'listening' });
      await wait(200);
    }
    if (!this.ready) throw new Error('The YouTube player did not load. Check your connection or ad blocker.');
    this.#command('addEventListener', 'onError');
  }

  #post(message) {
    this.frame.contentWindow.postMessage(JSON.stringify({ ...message, id: 1, channel: 'widget' }), YOUTUBE);
  }

  #command(func, ...args) { this.#post({ event: 'command', func, args }); }

  #receive(event) {
    if (event.source !== this.frame.contentWindow || event.origin !== YOUTUBE) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.event === 'onReady') this.ready = true;
    else if (message.event === 'onError') {
      this.error = PLAYER_ERRORS[message.info] ?? `YouTube error ${message.info}`;
      this.unplayable = PERMANENT_ERRORS.includes(message.info);
    }
    else if (message.info && typeof message.info === 'object') Object.assign(this.info, message.info);
  }

  get playing() { return this.info.playerState === PLAYING; }

  async #until(test, timeout, message) {
    for (const deadline = Date.now() + timeout; Date.now() < deadline; await wait(100)) {
      if (this.error) throw new Error(this.error);
      if (test()) return;
    }
    throw new Error(message);
  }

  #setActive(option) {
    this.active = option;
    clearInterval(this.watch);
    if (option) this.watch = setInterval(() => this.#watchEnd(), 100);
  }

  #reset() { this.error = null; this.unplayable = false; this.#setActive(null); this.#setState('idle'); return ++this.run; }

  #setState(state) {
    if (state === this.state) return;
    this.state = state;
    this.onState(state);
  }

  async readPlaylist(list) {
    this.#reset();
    this.info.playlist = null;
    this.#command('cuePlaylist', { list, listType: 'playlist' });
    await this.#until(() => this.info.playlist?.length, 20_000, 'The playlist is empty, private or not found.');
    return [...this.info.playlist];
  }

  /** Loads a video without playing it, to learn its title and real length. */
  async inspect(videoId) {
    this.#reset();
    this.info.duration = 0;
    this.#command('cueVideoById', videoId);
    await this.#until(() => this.info.duration > 0 && this.info.videoData?.video_id === videoId, 20_000, 'YouTube did not give its length');
    return { duration: this.info.duration, title: this.info.videoData.title || videoId };
  }

  setVolume(volume) {
    this.volume = volume;
    if (this.active) this.#level(volume);
  }

  #level(volume) { this.level = volume; this.#command('setVolume', volume); }

  /** Calls `step` with 0 to 1 for as long as the fade takes, unless another action replaces it. */
  async #fade(ms, run, step) {
    // By the clock, not by counting steps: browsers slow timers down in a window that is covered.
    const began = Date.now();
    for (let done = 0; done < 1 && run === this.run;) {
      done = Math.min(1, (Date.now() - began) / ms);
      this.#level(Math.round(step(done)));
      await wait(STEP_MS); // also after the last step, so that the player has heard it
    }
  }

  // The volume follows a square, because the ear hears an even change of volume as nothing at first and a drop at the end.

  /** From the volume right now. A fade that was already under way goes on instead of taking its full time again. */
  #fadeOut(ms, run) {
    const from = this.level;
    const left = Math.sqrt(Math.min(1, from / (this.volume || 1)));
    return this.#fade(Math.max(STEP_MS, ms * left), run, (done) => from * (1 - done) ** 2);
  }

  /** The volume to reach is read at each step, because the reader may move the slider meanwhile. */
  #fadeIn(ms, run) { return this.#fade(ms, run, (done) => this.volume * done ** 2); }

  /** Fades out, moves to the part, waits out ads and buffering, fades in. False if replaced. */
  async play(option, start = option.part.start) {
    const run = this.#reset();
    if (this.playing) {
      this.#setState('fading');
      await this.#fadeOut(this.#outMs, run);
    }
    if (run !== this.run) return false;
    const third = (option.part.end - start) * 1000 / 3; // a short part must not be all fades
    this.#outMs = Math.min(FADE_OUT_MS, third);
    this.#setState('waiting');
    const asked = Date.now();
    this.#level(0);
    if (this.info.videoData?.video_id === option.videoId && this.info.playerState !== ENDED) {
      this.#command('seekTo', start, true);
      this.#command('playVideo');
    } else {
      this.#command('loadVideoById', option.videoId, start);
    }
    this.info.currentTime = -1; // wait for fresh information
    try {
      await this.#until(
        () => {
          if (run !== this.run) return true;
          if (Date.now() - asked > STALL_MS) this.#setState('stalled'); // keeps waiting: it may be a long ad
          return this.playing && this.info.videoData?.video_id === option.videoId && Math.abs(this.info.currentTime - start) < 10;
        },
        120_000, 'YouTube did not start. Press play in the player');
    } catch (error) {
      if (run !== this.run) return false;
      this.#level(this.volume);
      this.#setState(this.unplayable ? 'idle' : 'stalled');
      throw error;
    }
    if (run !== this.run) return false;
    this.#setState('fading');
    await this.#fadeIn(Math.min(FADE_IN_MS, third), run);
    if (run !== this.run) return false;
    if (this.level !== this.volume) this.#level(this.volume); // moved after the last step
    this.#movedAt = Date.now();
    this.#setState('playing');
    this.#setActive(option);
    return true;
  }

  /** Loads a part without playing it, for a song that was paused. */
  cue(option, start) {
    this.#reset();
    this.#command('cueVideoById', option.videoId, start);
    this.#level(this.volume);
    this.info.playerState = CUED;
    this.#outMs = Math.min(FADE_OUT_MS, (option.part.end - start) * 1000 / 3);
    this.#setActive(option);
    this.#setState('paused');
  }

  async stop() {
    const run = this.#reset();
    if (this.playing) await this.#fadeOut(STOP_MS, run);
    if (run !== this.run) return;
    this.#command('pauseVideo');
    this.#level(this.volume);
  }

  /** Notices when the song stands still while it should play. */
  #watchState() {
    const { playerState, currentTime } = this.info;
    const paused = playerState === PAUSED || playerState === CUED;
    if (currentTime !== this.#lastTime || paused) this.#movedAt = Date.now();
    this.#lastTime = currentTime;
    const still = Date.now() - this.#movedAt;
    this.#setState(paused ? 'paused' : still > STALL_MS ? 'stalled' : still > FROZEN_MS ? 'waiting' : 'playing');
  }

  #watchEnd() {
    const option = this.active;
    this.#watchState();
    const nearEnd = this.playing && this.info.currentTime >= option.part.end - this.#outMs / 1000 - 0.5;
    if (!nearEnd && this.info.playerState !== ENDED) return;
    this.#setActive(null);
    this.onEnd(option);
  }
}
