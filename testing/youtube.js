// Stands in for YouTube's embedded player. It understands the messages that player.js sends to the frame, and
// answers like the real one. Tests look at what can be heard, not at which messages were sent.
const ORIGIN = 'https://www.youtube.com';
const UNSTARTED = -1;
const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const CUED = 5;
const REPORT_MS = 250;

export class FakeYouTube {
  online = true;
  loadingMs = 300; // how long a video takes to start: raise it for an ad or a slow connection
  duration = 200;
  errors = {};     // video ID -> error number
  playlists = {};  // list ID -> video IDs
  titles = {};     // list ID -> the playlist's title
  starts = [];     // each time a video began to play: { videoId, time, volume }
  audible = [];    // the videos that could be heard, in order
  volume = 100;
  videoId = '';
  time = 0;
  state = UNSTARTED;
  frozen = false;  // the song stands still, though YouTube says that it plays
  #loads = 0;
  #loading = false;
  #last = 0;
  #running = false;

  constructor(window) {
    this.window = window;
    this.frame = { postMessage: (data, target) => { if (target === ORIGIN) this.#receive(JSON.parse(data)); } };
    const { frame } = this;
    Object.defineProperty(window.HTMLIFrameElement.prototype, 'contentWindow', {
      configurable: true, get() { return this.src.startsWith(`${ORIGIN}/embed/`) ? frame : null; },
    });
  }

  get playing() { return this.state === PLAYING; }
  /** What the reader hears: the video's ID, or null for silence. */
  get heard() { return this.playing && this.volume > 0 ? this.videoId : null; }

  /** The reader presses pause or play in the video itself. */
  pressPause() { this.#move(); this.state = PAUSED; this.#report(); }
  pressPlay() { this.#move(); this.state = PLAYING; this.#report(); }

  /** Sends a message to the page. `from` can pretend to be someone else. */
  send(message, from = {}) {
    const event = new this.window.Event('message');
    this.window.dispatchEvent(Object.assign(event, { data: JSON.stringify(message), origin: ORIGIN, source: this.frame, ...from }));
  }

  #listen() { if (this.heard && this.heard !== this.audible.at(-1)) this.audible.push(this.heard); }

  #move() {
    const now = Date.now();
    if (this.playing && !this.frozen) this.time += (now - this.#last) / 1000;
    this.#last = now;
    if (this.playing && this.time >= this.duration) { this.time = this.duration; this.state = ENDED; }
  }

  #report() {
    this.#move();
    this.#listen();
    this.send({ event: 'infoDelivery', info: {
      playerState: this.state, currentTime: this.time, duration: this.state === UNSTARTED ? 0 : this.duration,
      videoData: { video_id: this.videoId, title: `Title of ${this.videoId}` }, volume: this.volume,
    } });
  }

  #receive({ event, func, args }) {
    if (!this.online) return;
    if (event === 'listening' && !this.#running) {
      this.#running = true;
      this.send({ event: 'onReady' });
      setInterval(() => this.#report(), REPORT_MS);
    }
    if (event !== 'command') return;
    this.#move();
    this[`_${func}`]?.(...args);
  }

  #open(videoId, time, state) {
    const load = ++this.#loads;
    this.#loading = true;
    Object.assign(this, { videoId, time, state: UNSTARTED });
    setTimeout(() => {
      if (load !== this.#loads) return;
      this.#loading = false;
      if (this.errors[videoId]) return this.send({ event: 'onError', info: this.errors[videoId] });
      this.#move();
      this.state = state;
      if (state === PLAYING) this.starts.push({ videoId, time, volume: this.volume });
      this.#report();
    }, this.loadingMs);
  }

  _loadVideoById(videoId, start = 0) { this.#open(videoId, start, PLAYING); }
  _cueVideoById(videoId) { this.#open(videoId, 0, CUED); }
  _cuePlaylist({ list }) {
    this.state = UNSTARTED;
    setTimeout(() => this.send({ event: 'infoDelivery', info: { playlist: this.playlists[list] ?? [] } }), this.loadingMs);
  }
  _seekTo(time) { this.time = time; if (this.playing) this.starts.push({ videoId: this.videoId, time, volume: this.volume }); }
  _playVideo() {
    if (this.state !== UNSTARTED) this.state = PLAYING;
    else if (!this.#loading && this.videoId) this.#open(this.videoId, this.time, PLAYING); // tries again after an error
  }
  _pauseVideo() { this.#loads++; this.#loading = false; this.state = PAUSED; }
  _setVolume(volume) { this.volume = volume; this.#listen(); }
}
