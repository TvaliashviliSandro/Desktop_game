class_name GameAudio
extends Node
## Sound is health. Each living pilgrim adds a faint voice to a choir under the music; when the Hush
## comes close the music is muffled (never silenced) and the choir fades into it.
## Sound effects are synthesised by tools/make_audio.py; the soundtrack (3-4 minute songs) is
## composed and rendered by tools/make_music.py into assets/music/.
## Game speed (Engine.time_scale) never touches the music: players are not affected by time_scale,
## fades run on real time, and AudioServer.playback_speed_scale is left alone.

const DIR := "res://assets/audio/"
const VOICES := 8
const CHOIR_DB := -31.0  # the old pilgrim drones, now just a whisper of choir under the music
const WIND_QUIET := 6.0  # wind sits this many dB lower than it used to, so the music can breathe

var game: Node
var voices: Array[AudioStreamPlayer] = []
var wind: AudioStreamPlayer
var music: MusicDeck
var lowpass: AudioEffectLowPassFilter
var song_bus := -1
var _sfx_pool: Array[AudioStreamPlayer] = []
var _wind_base := -14.0 - WIND_QUIET


## Each region sings in its own key and has its own wind.
func set_region(i: int) -> void:
	var pitches := [1.0, 0.8909, 1.1225, 0.9439]  # D, B (down 2 semitones), E (up 2), C#
	var winds := [-14.0, -11.0, -8.0, -10.0]
	var p: float = pitches[i % pitches.size()]
	var tw := create_tween().set_parallel(true).set_ignore_time_scale(true)
	for v in voices:
		tw.tween_property(v, "pitch_scale", p, 6.0)
	_wind_base = winds[i % winds.size()] - WIND_QUIET


## Music volume, 0..1 (linear). The master Volume slider in the pause menu still scales everything.
func set_music_volume(linear: float) -> void:
	if music:
		music.user_db = linear_to_db(maxf(linear, 0.0001))


func _ready() -> void:
	song_bus = AudioServer.bus_count
	AudioServer.add_bus()
	AudioServer.set_bus_name(song_bus, "Song")
	AudioServer.set_bus_send(song_bus, "Master")
	lowpass = AudioEffectLowPassFilter.new()
	lowpass.cutoff_hz = 12000
	AudioServer.add_bus_effect(song_bus, lowpass)
	var rev := AudioEffectReverb.new()
	rev.room_size = 0.9
	rev.wet = 0.35
	rev.damping = 0.4
	AudioServer.add_bus_effect(song_bus, rev)

	for i in VOICES:
		var p := AudioStreamPlayer.new()
		p.stream = _looped(DIR + "voice_%d.wav" % i)
		p.bus = "Song"
		p.volume_db = -60.0
		add_child(p)
		voices.append(p)
	wind = AudioStreamPlayer.new()
	wind.stream = _looped(DIR + "wind.wav")
	wind.volume_db = _wind_base
	add_child(wind)
	for i in 6:
		var s := AudioStreamPlayer.new()
		add_child(s)
		_sfx_pool.append(s)

	music = MusicDeck.new()
	music.game = game
	add_child(music)
	music.begin()  # the title screen gets music too


func start() -> void:
	for p in voices:
		p.play()  # all at once, so the chord stays in step
	wind.play()
	if music and not music.is_playing():
		music.begin()


func _looped(path: String) -> AudioStream:
	var s := load(path) as AudioStreamWAV
	if s == null:
		return null
	s = s.duplicate()
	s.loop_mode = AudioStreamWAV.LOOP_FORWARD
	s.loop_begin = 0
	s.loop_end = s.data.size() / 2  # 16-bit mono frames
	return s


func sfx(name: String, db := -6.0, pitch := 1.0) -> void:
	var stream := load(DIR + name + ".wav") as AudioStream
	for s in _sfx_pool:
		if not s.playing:
			s.stream = stream
			s.volume_db = db
			s.pitch_scale = pitch
			s.play()
			return


func _process(delta: float) -> void:
	if game == null or not game.started:
		return
	delta = delta / maxf(Engine.time_scale, 0.01)  # sound changes in real time, whatever the game speed
	var alive: int = game.pilgrims_alive()
	var gap := 99.0
	if alive > 0:
		gap = game.pilgrim_centroid().y - game.hush_level
	for i in VOICES:
		var target := CHOIR_DB - i * 0.8 if i < alive else -60.0
		voices[i].volume_db = move_toward(voices[i].volume_db, target, delta * 12.0)
	# The Hush swallows sound: muffle as it nears; the choir goes silent inside it, the music only dims.
	var closeness := clampf(1.0 - gap / 10.0, 0.0, 1.0)
	var inside := clampf(1.0 - gap / 2.0, 0.0, 1.0)
	lowpass.cutoff_hz = lerpf(lowpass.cutoff_hz, lerpf(12000.0, 350.0, closeness), clampf(delta * 2.0, 0, 1))
	AudioServer.set_bus_volume_db(song_bus, lerpf(0.0, -30.0, inside))
	wind.volume_db = lerpf(_wind_base, -30.0, closeness)
	if music:
		music.hush_closeness = closeness
		music.hush_inside = inside


## The soundtrack: a shuffled playlist on its own "Music" bus with ~5.5 s crossfades. Runs while the
## game is paused (the menu keeps its music) and always on real time, never on game time.
## Normal play shuffles the calm fantasy and tavern songs (05-17) with no track twice in a row;
## "Dawn at the Crown" plays only when the Crown is lit. Songs 01-03 are kept on disk but are not in
## the shuffle.
class MusicDeck:
	extends Node

	const MUSIC_DIR := "res://assets/music/"
	const TRACKS := ["01_lanterns_up_the_ridge", "02_pale_steps", "03_shades_in_the_snow", "04_dawn_at_the_crown",
		"05_the_lantern_road", "06_hollow_of_the_old_spells", "07_procession_to_the_peaks", "08_embers_under_snow",
		"09_the_slow_jig_of_mistfall_pass", "10_candlelight_waltz_at_the_waystation", "11_the_lamplighters_ballad",
		"12_smoke_over_the_old_shrine", "13_the_wheel_fiddler_of_greyhollow", "14_lanterns_in_two_voices",
		"15_lament_for_a_fallen_lantern", "16_hearthfire_at_the_last_inn", "17_round_of_the_seven_lanterns"]
	const PLAYLIST := [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]  # indices into TRACKS for the regular shuffle
	const VICTORY_TRACK := 3
	const CROSSFADE := 5.5
	const BASE_DB := -6.0

	var game: Node
	var user_db := 0.0
	var hush_closeness := 0.0  # 0 = far, 1 = the Hush is right under the pilgrims
	var hush_inside := 0.0
	var bus := -1
	var lowpass: AudioEffectLowPassFilter
	var players: Array[AudioStreamPlayer] = []
	var cur := 0  # index into players of the track that is (mainly) playing
	var track := -1
	var _queue: Array[int] = []
	var _fade_from := -1.0  # real-time msec when the current crossfade began, or -1
	var _victory_seen := false
	var _cutoff := 20000.0
	var _last_ms := 0

	func _ready() -> void:
		process_mode = Node.PROCESS_MODE_ALWAYS
		bus = AudioServer.get_bus_index("Music")
		if bus == -1:
			bus = AudioServer.bus_count
			AudioServer.add_bus()
			AudioServer.set_bus_name(bus, "Music")
			AudioServer.set_bus_send(bus, "Master")
			lowpass = AudioEffectLowPassFilter.new()
			lowpass.cutoff_hz = 20000.0
			lowpass.resonance = 0.4
			AudioServer.add_bus_effect(bus, lowpass)
		else:
			lowpass = AudioServer.get_bus_effect(bus, 0) as AudioEffectLowPassFilter
		for i in 2:
			var p := AudioStreamPlayer.new()
			p.bus = "Music"
			p.volume_db = -80.0
			p.process_mode = Node.PROCESS_MODE_ALWAYS
			add_child(p)
			players.append(p)
		_last_ms = Time.get_ticks_msec()

	func is_playing() -> bool:
		return players.size() > 0 and (players[0].playing or players[1].playing)

	func begin() -> void:
		if is_playing():
			return
		_queue_refill(-1)
		_play(_queue.pop_front(), false)

	func play_track(i: int) -> void:
		if i == track and is_playing():
			return
		_play(i, true)

	## A fresh shuffle of the calm playlist that never starts with the song that just played.
	func _queue_refill(avoid: int) -> void:
		var pool: Array[int] = []
		pool.assign(PLAYLIST)
		pool.shuffle()
		if pool.size() > 1 and pool[0] == avoid:
			pool.append(pool.pop_front())
		_queue = pool

	func _next_track() -> int:
		if _queue.is_empty():
			_queue_refill(track)
		var nxt: int = _queue.pop_front()
		if nxt == track and not _queue.is_empty():  # e.g. right after the victory song
			_queue.append(nxt)
			nxt = _queue.pop_front()
		return nxt

	func _load(i: int) -> AudioStream:
		var s := load(MUSIC_DIR + TRACKS[i] + ".ogg") as AudioStream
		if s is AudioStreamOggVorbis:
			(s as AudioStreamOggVorbis).loop = false  # the playlist decides what comes next
		return s

	func _play(i: int, crossfade: bool) -> void:
		var s := _load(i)
		if s == null:
			return
		track = i
		var nxt := 1 - cur if crossfade and players[cur].playing else cur
		if nxt == cur:
			players[1 - cur].stop()
		players[nxt].stream = s
		players[nxt].volume_db = -80.0 if crossfade else _db(1.0)
		players[nxt].play()
		if nxt != cur:
			_fade_from = Time.get_ticks_msec()
			cur = nxt
		else:
			_fade_from = -1.0

	func _db(lin: float) -> float:
		return linear_to_db(maxf(lin, 0.0001)) + BASE_DB

	func _process(_delta: float) -> void:
		var now := Time.get_ticks_msec()
		var real_dt := clampf((now - _last_ms) / 1000.0, 0.0, 0.25)  # real time, not game time
		_last_ms = now
		if game and "victory" in game and game.victory and not _victory_seen:
			_victory_seen = true
			_queue.clear()
			play_track(VICTORY_TRACK)
		var p := players[cur]
		if _fade_from >= 0.0:
			var k := clampf((now - _fade_from) / 1000.0 / CROSSFADE, 0.0, 1.0)
			p.volume_db = _db(k)
			players[1 - cur].volume_db = _db(1.0 - k)
			if k >= 1.0:
				players[1 - cur].stop()
				_fade_from = -1.0
		elif p.playing and p.stream:
			var remaining := p.stream.get_length() - p.get_playback_position()
			if remaining < CROSSFADE:
				_play(_next_track(), true)
		elif not p.playing and track >= 0:
			_play(_next_track(), false)  # finished without a crossfade (e.g. after a long hitch)
		# The Hush muffles the music, gently: never below ~1500 Hz, at most 7 dB quieter.
		var target := lerpf(20000.0, 1500.0, pow(hush_closeness, 1.5))
		_cutoff = lerpf(_cutoff, target, clampf(real_dt * 1.5, 0.0, 1.0))
		if lowpass:
			lowpass.cutoff_hz = _cutoff
		AudioServer.set_bus_volume_db(bus, user_db - 3.0 * hush_closeness - 4.0 * hush_inside)
