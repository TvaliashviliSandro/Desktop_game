class_name GameAudio
extends Node
## Sound is health. Each living pilgrim adds a voice to the song; when the Hush comes close the song
## is muffled, and inside it there is silence. All sounds are synthesised by tools/make_audio.py.

const DIR := "res://assets/audio/"
const VOICES := 8

var game: Node
var voices: Array[AudioStreamPlayer] = []
var wind: AudioStreamPlayer
var lowpass: AudioEffectLowPassFilter
var song_bus := -1
var _sfx_pool: Array[AudioStreamPlayer] = []
var _wind_base := -14.0


## Each region sings in its own key and has its own wind.
func set_region(i: int) -> void:
	var pitches := [1.0, 0.8909, 1.1225, 0.9439]  # D, B (down 2 semitones), E (up 2), C#
	var winds := [-14.0, -11.0, -8.0, -10.0]
	var p: float = pitches[i % pitches.size()]
	var tw := create_tween().set_parallel(true)
	for v in voices:
		tw.tween_property(v, "pitch_scale", p, 6.0)
	_wind_base = winds[i % winds.size()]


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
	wind.volume_db = -14.0
	add_child(wind)
	for i in 6:
		var s := AudioStreamPlayer.new()
		add_child(s)
		_sfx_pool.append(s)


func start() -> void:
	for p in voices:
		p.play()  # all at once, so the chord stays in step
	wind.play()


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
	var alive: int = game.pilgrims_alive()
	var gap := 99.0
	if alive > 0:
		gap = game.pilgrim_centroid().y - game.hush_level
	for i in VOICES:
		var target := -12.0 - i * 0.8 if i < alive else -60.0
		voices[i].volume_db = move_toward(voices[i].volume_db, target, delta * 12.0)
	# The Hush swallows sound: muffle as it nears, silence inside it.
	var closeness := clampf(1.0 - gap / 10.0, 0.0, 1.0)
	lowpass.cutoff_hz = lerpf(lowpass.cutoff_hz, lerpf(12000.0, 350.0, closeness), clampf(delta * 2.0, 0, 1))
	AudioServer.set_bus_volume_db(song_bus, lerpf(0.0, -30.0, clampf(1.0 - gap / 2.0, 0.0, 1.0)))
	wind.volume_db = lerpf(_wind_base, -26.0, closeness)
