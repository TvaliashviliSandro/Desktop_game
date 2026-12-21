extends Node
## T1-10 Pilgrim voices: short speech bubbles over a pilgrim when something happens to them.
## Polls game.pilgrims every frame (pilgrims come and go), watches each one's own state, and says
## one line from a table by situation and role. At most one new bubble per 4 s on the whole
## mountain, and each pilgrim speaks at most once every 20 s.

var game: Node

const GLOBAL_GAP := 4.0
const PILGRIM_GAP := 20.0
const SHOW_TIME := 3.2

## situation -> role (Pilgrim.Role order: WANDERER, LAMPBEARER, SCOUT, ELDER, CHILD) -> lines
const LINES := {
	"stuck": [
		["No way on from here.", "The path just... ends.", "Which way now?"],
		["Hold the light. We'll find a way.", "Show us a road, mountain."],
		["Too sheer even for me!", "I'd climb it, if it let me.", "Give me a ledge, anything!"],
		["Too steep for my old legs.", "I have climbed worse. Not lately.", "Patience. The mountain listens."],
		["It's too high! I can't!", "Where do we go now?", "Can you carry me up?"],
	],
	"refuse": [
		["Not down there. Not into that.", "That way only goes down."],
		["The light won't go into the Hush.", "We wait up here."],
		["Down there? Not even I'm that bold.", "The low road is a grave."],
		["Never walk toward the silence.", "I've seen what waits below."],
		["I don't want to go down there!", "It's dark down there..."],
	],
	"fear": [
		["I hear the Hush...", "It's rising. I can feel it.", "Cold at my heels."],
		["Stay in my light. Stay close.", "Keep walking. Don't look down."],
		["Faster! It's right behind us!", "Run, all of you!"],
		["The quiet is coming for us.", "Sing, if you have breath left."],
		["I'm scared. I'm so scared.", "Hold my hand?", "It's whispering my name..."],
	],
	"shade": [
		["Something moves in the dark.", "What is that?"],
		["Shade! Behind my lamp, all of you!", "It fears the light. Stay close."],
		["A shade! I'll draw it off!", "I see it. Watch your backs."],
		["A shade of the Hush. Do not stare.", "It wears a face I once knew."],
		["There's a shadow walking!", "Make it go away!"],
	],
	"arrive": [
		["Warmth. At last.", "We made it."],
		["Another fire lit. Another night.", "Gather round. Rest your feet."],
		["First to the fire!", "Easy! What's next?"],
		["The old songs still work.", "I remember this fire."],
		["We did it! We did it!", "It's so warm!", "Can we sing now?"],
	],
	"join": [
		["Room for one more.", "Walk with us."],
		["Welcome. Share our light.", "You're safe now."],
		["A new face! Keep up.", "Another lantern. Good."],
		["Welcome, child of the snow.", "No one climbs alone."],
		["Hi! Do you want to walk with me?", "A new friend!"],
	],
	"freed": [
		["There! A way opens.", "Oh. That works."],
		["The mountain heard us.", "A road. Follow my light."],
		["Is that a bridge? Bless the mountain.", "Now we're moving!"],
		["The stone itself remembers kindness.", "Thank you, old mountain."],
		["The ground moved! Did you see?", "Magic!"],
	],
	"wait": [
		["We'll wait.", "Resting. Gladly."],
		["Hold here. Let it shape a way.", "We stop. Trust the mountain."],
		["Waiting? Fine. Just not long.", "My feet itch to go."],
		["A breath, then. Good.", "My knees thank you."],
		["Are we there yet?", "Why did we stop?"],
	],
	"waitgroup": [
		["Where are the others?", "Come on, catch up!"],
		["I'll wait for the stragglers.", "No one left behind."],
		["Too slow, the lot of you!", "I'll wait. Just this once."],
		["Wait for the young ones.", "We walk together or not at all."],
		["Wait for me! Wait!", "Everybody's so far..."],
	],
	"storm": [
		["Can't see a thing.", "This wind cuts to the bone."],
		["Follow my lamp through the snow.", "Heads down. Keep moving."],
		["I've lost the path in this!", "Blizzard. Of course."],
		["The mountain is angry tonight.", "Storms pass. So shall we."],
		["The snow hurts my face!", "I can't see anyone!"],
	],
	"tired": [
		["I need to sit a moment.", "Just a breath."],
		["A short rest, then on.", "Even lamps need tending."],
		["Fine. A minute. One.", "Out of breath, not courage."],
		["These bones need rest.", "Slowly. Slowly now."],
		["My legs are so tired...", "Can we stop for a bit?"],
	],
	"start": [
		["Up, then. Always up.", "One more mountain."],
		["Lanterns lit. Walk close.", "Follow the light, all of you."],
		["I'll lead. Try to keep up!", "The summit won't climb itself."],
		["Slow and steady, young ones.", "I have walked this road before."],
		["Is it far? Is it very far?", "I'll carry the song!"],
	],
	"return": [
		["I was... somewhere quiet.", "Did I sleep?"],
		["My lamp is lit again.", "Back. Still burning."],
		["Ha! Not yet, Hush!", "Back on my feet."],
		["The silence let me go. This time.", "I heard you calling."],
		["I was so cold! Thank you!", "I'm back! I'm back!"],
	],
}

var _global_t := 0.0
var _cool := {}        # pilgrim instance id -> seconds until they may speak again
var _prev := {}        # pilgrim instance id -> Dictionary of last seen flags
var _was_halted := false
var _was_storm := false
var _t := 0.0
var _said_start := false
var rng := RandomNumberGenerator.new()


func setup() -> void:
	rng.randomize()


func _process(delta: float) -> void:
	if game == null or not game.started:
		return
	_t += delta
	_global_t = maxf(0.0, _global_t - delta)
	for k in _cool.keys():
		_cool[k] -= delta
	var alive: Array = []
	for p in game.pilgrims:
		if is_instance_valid(p) and p.is_alive():
			alive.append(p)
	# group events (one speaker)
	if not _said_start and _t > 1.5 and not alive.is_empty():
		_said_start = say(alive[0], "start")
	if game.halted and not _was_halted and not alive.is_empty():
		say(alive[rng.randi() % alive.size()], "wait")
	_was_halted = game.halted
	var storm := false
	if game.dangers and game.dangers.is_inside_tree():
		storm = game.dangers.storm > 0.5
	if storm and not _was_storm and not alive.is_empty():
		say(alive[rng.randi() % alive.size()], "storm")
	_was_storm = storm
	var shades: Array = get_tree().get_nodes_in_group("shade")
	for p in alive:
		var id: int = p.get_instance_id()
		var now := {
			"stuck": p.stuck and p.marker.text == "?",
			"refuse": p.stuck and p.marker.text == "!",
			"fear": p.fear > 0.7,
			"sing": p.state == Pilgrim.State.SING,
			"rest": p.state == Pilgrim.State.REST,
			"waitgroup": p.get("_waiting") == true,
			"shade": _shade_near(p, shades),
			"stray": p.is_in_group("stray"),
		}
		if not _prev.has(id):
			_prev[id] = now
			if _t > 3.0 and not p.is_in_group("stray"):
				say(p, "join")
			continue
		var was: Dictionary = _prev[id]
		_prev[id] = now
		if now.stray:
			continue
		if was.stray:
			say(p, "join")  # a lone pilgrim on the mountainside just joined the group
		elif now.stuck and not was.stuck:
			say(p, "stuck")
		elif now.refuse and not was.refuse:
			say(p, "refuse")
		elif (was.stuck or was.refuse) and not (now.stuck or now.refuse) and not game.halted:
			say(p, "freed")
		elif now.shade and not was.shade:
			say(p, "shade")
		elif now.fear and not was.fear:
			say(p, "fear")
		elif now.sing and not was.sing:
			say(p, "arrive")
		elif now.waitgroup and not was.waitgroup:
			say(p, "waitgroup")
		elif now.rest and not was.rest:
			say(p, "tired")
	for id in _prev.keys():
		if not is_instance_id_valid(id):
			_prev.erase(id)
			_cool.erase(id)


func _shade_near(p: Node3D, shades: Array) -> bool:
	for s in shades:
		if is_instance_valid(s) and (s as Node3D).global_position.distance_to(p.global_position) < 10.0:
			return true
	return false


## Say a line from `situation` over pilgrim `p` (respects the rate limits unless `force`).
func say(p: Node3D, situation: String, force := false) -> bool:
	if not is_instance_valid(p) or not LINES.has(situation):
		return false
	var id := p.get_instance_id()
	if not force and (_global_t > 0.0 or _cool.get(id, 0.0) > 0.0):
		return false
	var by_role: Array = LINES[situation]
	var r: int = clampi(int(p.get("role")), 0, by_role.size() - 1)
	var pool: Array = by_role[r]
	show_line(p, pool[rng.randi() % pool.size()])
	_global_t = GLOBAL_GAP
	_cool[id] = PILGRIM_GAP
	return true


func show_line(p: Node3D, text: String) -> void:
	var old := p.get_node_or_null("Bark")
	if old:
		old.free()
	var l := Label3D.new()
	l.name = "Bark"
	l.text = text
	l.font_size = 38
	l.outline_size = 56
	l.outline_modulate = Color(0.05, 0.06, 0.1, 0.78)
	l.modulate = Color(1.0, 0.94, 0.82, 0.0)
	l.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	l.no_depth_test = true
	l.fixed_size = true
	l.pixel_size = 0.0006
	l.render_priority = 2
	l.outline_render_priority = 1
	l.width = 900.0
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.position.y = 3.0
	p.add_child(l)
	var tw := l.create_tween()
	tw.tween_property(l, "modulate:a", 1.0, 0.35)
	tw.parallel().tween_property(l, "position:y", 3.15, 0.35)
	tw.tween_interval(SHOW_TIME - 0.95)
	tw.tween_property(l, "modulate:a", 0.0, 0.6)
	tw.parallel().tween_property(l, "outline_modulate:a", 0.0, 0.6)
	tw.tween_callback(l.queue_free)
	print("BARK %s: %s" % [p.get("display_name"), text])
