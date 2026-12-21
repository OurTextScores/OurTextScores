// A stand-in for the YouTube IFrame API: a clock that plays in real time and reports in 250 ms steps.
window.fakeYoutubeCalls = [];
window.YT = {
  Player: class {
    constructor(el, opts) {
      this.opts = opts; this.t = opts.playerVars?.start || 0; this.state = 5; this.rate = 1;
      el.textContent = 'fake video ' + opts.videoId; el.style.color = 'white';
      window.fakeYT = this;
      setTimeout(() => opts.events?.onReady?.({ target: this }), 0);
    }
    trueTime() { return this.state === 1 ? this.t0 + ((performance.now() - this.p0) / 1000) * this.rate : this.t; }
    getCurrentTime() { return Math.floor(this.trueTime() * 4) / 4; }
    getDuration() { return 600; }
    getPlayerState() { return this.state; }
    getPlaybackRate() { return this.rate; }
    setState(s) { this.state = s; this.opts.events?.onStateChange?.({ data: s, target: this }); }
    seekTo(s) { window.fakeYoutubeCalls.push(['seekTo', s]); this.t = s; this.t0 = s; this.p0 = performance.now(); }
    playVideo() { this.t0 = this.trueTime(); this.p0 = performance.now(); this.setState(1); }
    pauseVideo() { this.t = this.trueTime(); this.setState(2); }
    cueVideoById(a) { window.fakeYoutubeCalls.push(['cue', a.videoId]); this.t = a.startSeconds || 0; this.setState(5); }
    loadVideoById(a) { this.cueVideoById(a); this.playVideo(); }
    destroy() {}
  },
};
setTimeout(() => window.onYouTubeIframeAPIReady?.(), 0);
