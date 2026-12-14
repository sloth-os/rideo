# Game engines for the 3D-Editor desk: hand labels of the desk's commits (as of 2026-12-14)

Research note for [Game engines for the 3D-Editor desk](../../reports/Game%20engines%20for%20the%203D-Editor%20desk.md), written on 2026-12-14 against rideo `feb6949` and the 3D-Editor `6805509`. Facts are marked verified, likely or uncertain; each note says how it cites paths. The fact-check and the devil's advocate that tested the conclusions are in [challenges.md](challenges.md).
One reader's hand labels of the 284 commits on the 3D-Editor's `main` from `1cac5ac` (2026-12-01) to `6805509` (2026-12-10), behind the shares in [desk_engine_inventory.md](desk_engine_inventory.md). Another reader could move a share by about 5 points.

| Label | Meaning | Commits |
|---|---|---|
| direction | Direction rules: cameras, framing, facings, stage cheats, continuity, feedback | 159 |
| mechanics | Body and contact mechanics: poses, reach, contact, clearance, footing, gait | 75 |
| wording | Teaching the desk new English wording only | 28 |
| infrastructure | Protocol, desk state, server tools, tests and CI | 16 |
| assets | Assets and render look | 6 |

**Reads words** marks the 124 commits that add to or change how shot words are read, whatever their label.

| # | Label | Reads words | Commit | Subject |
|---|---|---|---|---|
| 1 | infrastructure |  | `924b286` | core: the desk state container, limits and lineage in core |
| 2 | infrastructure |  | `87f7403` | core: stage a brief with the host's blocking; stagings write a lineage |
| 3 | infrastructure |  | `2a92149` | core: test that a staging's memory estimate counts a blocking's marks and walks |
| 4 | infrastructure |  | `f6edc7d` | server: desk_stage_brief takes a host blocking; desk_state_export and desk_state_import |
| 5 | infrastructure |  | `0a60ee9` | e2e: the desk opens a host server's staging, and a person's edit goes back to the server |
| 6 | infrastructure |  | `f4fc616` | core: a host's set pieces and beats, standing on the set, cameras that see past set pieces |
| 7 | mechanics |  | `9c42d1b` | core: beats aimed at the brief's elements and the set's landmarks; unheld props stood on; natural models in rows; camera_inside by the geometry |
| 8 | mechanics |  | `e32be30` | core: the hug and offer_hand poses |
| 9 | direction |  | `4421424` | core: subject_blocked, and cameras turned until each subject is seen |
| 10 | mechanics |  | `66d0c90` | core: the stumble pose |
| 11 | direction |  | `3cab20e` | core: an over-the-shoulder shot stays one; water shows in the clay look |
| 12 | direction |  | `e236374` | core: a host's previz composed: heads and arms whole, establishing shots framing the place; hugs touch; walks that stop |
| 13 | direction |  | `ce95016` | core: a host's previz turns a jump cut's later camera round its subjects |
| 14 | direction | yes | `a2f8b0f` | core: looks at heads and at things' middles; a host's shoulder shot stays one; wide shots frame the pieces they name |
| 15 | mechanics |  | `2b61d3d` | core: a host's marks moved out of the pieces they stand in; hugs stop short of a root |
| 16 | assets |  | `2f6e38c` | core: the colour look — clay in each material's own colour, for a previz read at a glance |
| 17 | infrastructure |  | `50bc113` | desk: a host's blocking pins its props; a stream runs under a footbridge |
| 18 | direction |  | `f083036` | desk: a composed over-the-shoulder keeps the near subject to a third of the frame |
| 19 | mechanics |  | `33c0909` | desk: a beat's pose holds after a walk arrives, so a trip stays a trip |
| 20 | mechanics |  | `db9e021` | desk: hands hold on — a hug wraps round what it holds, an offered hand is taken; a tall pine |
| 21 | direction |  | `0edf09d` | desk: a composed over-the-shoulder a piece blocks steps in toward the near shoulder |
| 22 | assets |  | `3805cb0` | desk: a trail sign with one plank, and props a blocking turns |
| 23 | assets |  | `fb3b7a6` | desk: a host's tree grows as its kind does, on its trunk; a tree root |
| 24 | direction |  | `d6aa886` | desk: a previz's camera grammar — walks cross the frame, hugs from the side, heads clear |
| 25 | mechanics |  | `81c224b` | desk: hands held through a move, flat pieces in the ground, no sun in a previz's sky |
| 26 | direction |  | `6260f48` | desk: a hug filmed from the hugger's front, beyond what it hugs, its arms near level |
| 27 | direction | yes | `10a48e3` | desk: a full framing, head to toe, that a medium's words ask for |
| 28 | direction |  | `0b0043d` | desk: a rail across a body counts as blocking it, and a camera rises over one no turn escapes |
| 29 | mechanics |  | `207e2ed` | desk: the arm a taker's reach holds out that does not take the hand hangs |
| 30 | direction |  | `58deea1` | desk: a shot's travel is the way those who move go, not halved by one who waits |
| 31 | direction |  | `857c542` | desk: a single keeps the line through where the other of the pair last stood |
| 32 | direction |  | `b1d913a` | desk: a hug filmed from its side again |
| 33 | direction |  | `62c3432` | desk: a previz's cameras and bodies as round 18 of the hiking film asked |
| 34 | direction | yes | `68c2f01` | desk: a wide's camera place is not what it frames; "from boots to" asks for the feet |
| 35 | direction |  | `d91e47f` | desk: a previz's three-quarter turns 45°, so a single keeps her face |
| 36 | direction |  | `12af50e` | desk: a jump cut no plan-keeping turn clears takes one that keeps the plan's order |
| 37 | infrastructure |  | `5f3e991` | Revert "desk: a previz's three-quarter turns 45°, so a single keeps her face" |
| 38 | direction |  | `c0d5f9b` | desk: a previz's cameras see its bodies whole, past a footbridge's rails |
| 39 | assets |  | `cae0f29` | desk: a mannequin's dark nose stands out, so its facing reads in profile |
| 40 | mechanics |  | `4d561c9` | desk: a stumble is caught off balance, its hips near standing height |
| 41 | direction |  | `fa162a7` | desk: a previz's cameras see its beats; looks end at the cut; over-the-shoulders stay ones |
| 42 | mechanics |  | `3fc1e07` | desk: plank gaps are no floor; beat poses hold; a previz's plan is judged by the face where its review looks |
| 43 | direction |  | `6f5b569` | desk: a previz ranks a refit by its facings before its thirds; a stride's walk is filmed across |
| 44 | mechanics |  | `44be134` | desk: a bowed face reads ahead; a previz facing is chest and face; hug beats close; trips land |
| 45 | mechanics |  | `8334d15` | desk: a previz's sits rest on a seat, and an over-the-shoulder frames one who settles whole |
| 46 | direction |  | `24d8ed2` | desk: a previz films a lone subject's three-quarter 50° round from its front |
| 47 | direction |  | `c832fb4` | desk: a previz's two who face each other open to the audience |
| 48 | direction | yes | `01e8c89` | desk: a sitter's seat is not what it stands in; a jump cut no turn escapes changes size; a look round opens; talk keeps hands down |
| 49 | direction |  | `27f4676` | desk: a previz's look at a shot's first frame is there at the cut |
| 50 | mechanics | yes | `5b8d55b` | desk: a point a shot's words raise points up (point_up, 30° above the shoulder line) |
| 51 | direction |  | `a8d2faf` | desk: a previz's look behind at a shot's first frame turns round at the cut |
| 52 | direction | yes | `e9960f4` | desk: a profile a previz shot's words ask for is filmed side-on, from the audience's side |
| 53 | direction | yes | `77a7a1b` | desk: a previz camera its shot's words tilt is tilted so ("tilted down 15° so no sky band") |
| 54 | direction |  | `2f73e52` | desk: a composed shot that frames the whole figure keeps its feet in the frame |
| 55 | mechanics | yes | `68e31ce` | desk: a head a previz shot's words lower bows to the thing it looks at |
| 56 | direction |  | `511aafe` | desk: two opened to the audience look at each other opened too, faces three-quarters |
| 57 | direction | yes | `4c5078e` | desk: a composed shot frames a prop whole, and one whose words ask for it whole frames it |
| 58 | mechanics |  | `00e8dba` | desk: a previz trip lands braced, its chest on what it falls against and its hands flat on it |
| 59 | direction |  | `dd1df25` | desk: a composed over-the-shoulder steps back until a far subject's whole settle fits the frame |
| 60 | mechanics |  | `3615838` | desk: a previz sit with no seat near turns onto one a metre off, its feet clear, and rises over them |
| 61 | mechanics |  | `d306730` | desk: previz legs stand clear of the set: a hug swung round its trunk off the root, a stand moved off it |
| 62 | mechanics |  | `9c2c1e0` | desk: a previz look_up at one level with it lifts the chin 20°, there or where last seen |
| 63 | direction |  | `5828772` | desk: a composed push-in pushes no further than its people keep their room |
| 64 | infrastructure |  | `576361d` | docs: rewrap the desk's composition bullet within 100 columns |
| 65 | mechanics |  | `9acefe4` | desk: legs a swing round what they hold cannot clear step back off it instead |
| 66 | direction |  | `e9e4397` | desk: the cuts after one kept across the line keep the side it showed |
| 67 | direction |  | `a665a7f` | desk: a planned subject on the other side of the frame at the first or last frame is a plan_mismatch |
| 68 | mechanics |  | `7122d6f` | desk: one facing where a sitter sat keeps a turn of its own a beat gives it |
| 69 | mechanics | yes | `64d07f0` | desk: words that keep the head down through a look keep a look at the cast low too |
| 70 | direction | yes | `142a0c1` | desk: a tilt down the words give no amount tilts a camera 10°, so its no-sky words count |
| 71 | mechanics |  | `420be58` | desk: a hug or trip too close to step round steps out from what it holds, still facing it |
| 72 | direction | yes | `90dd06e` | desk: a shot whose words frame it chest-up is framed chest-up |
| 73 | direction |  | `551bb2d` | desk: an over-the-shoulder's far eyeline is cheated 25° off the lens |
| 74 | wording | yes | `44a6b35` | desk: words that keep the hands down and then lift one keep the talk's gesture |
| 75 | direction | yes | `a7853b6` | desk: a set piece the words put behind the subjects and the camera does not show is a plan_mismatch |
| 76 | direction |  | `b3571f0` | desk: a composed frame keeps a hand in a gesture whole, to its fingertips |
| 77 | direction |  | `9d76617` | desk: a composed single is panned to the side of the frame its plan puts it on |
| 78 | direction | yes | `1d63ba9` | desk: a camera its words stand where another shot's stands takes that camera |
| 79 | direction |  | `f621e63` | desk: a tilt raising the camera would block is made where the camera stands |
| 80 | infrastructure |  | `c5db229` | Revert "desk: a hug or trip too close to step round steps out from what it holds, still facing it" |
| 81 | direction |  | `c1745cc` | desk: a composed over-the-shoulder puts the far subject on the third away from the near shoulder |
| 82 | mechanics | yes | `adf1e7c` | desk: a hug its words lean in leans in from its feet, its chest still at the bark |
| 83 | direction |  | `41163ae` | desk: a composed push-in tilts up onto the head it would push out of the frame |
| 84 | mechanics |  | `1fc1b08` | desk: a glance behind that a look elsewhere ends at once turns the head alone |
| 85 | mechanics |  | `40144b9` | desk: a jump is an upright hop on the spot, its arms hanging at its sides |
| 86 | mechanics | yes | `631bdf3` | desk: one holding a hand out whom its words lean in by name leans in from its feet |
| 87 | mechanics |  | `c279ba7` | desk: a look behind that the body does not turn to goes over the shoulder on its side |
| 88 | mechanics |  | `806853c` | desk: a hug that ends a walk closes on the piece it looks at, and a lean is from upright |
| 89 | direction | yes | `5194c73` | desk: two who face each other open 40° where the shot's words open their faces to camera |
| 90 | direction |  | `a22d490` | desk: an over-the-shoulder's plan_mismatch names the piece in the way of its camera |
| 91 | direction | yes | `1aeec61` | desk: a push or pull its words make shallow goes that far |
| 92 | direction | yes | `952f54a` | desk: warn of one who walks further than its shot's words keep it to |
| 93 | direction | yes | `47675d9` | desk: a face its shot's words open to the camera turns to it, once the cameras stand |
| 94 | mechanics |  | `4a34d22` | desk: an offered hand a shot opens on reaching for is held from its first frame |
| 95 | direction |  | `65e1974` | desk: a host's plan mismatch says how far to turn one who faces otherwise than planned |
| 96 | direction | yes | `e279fa5` | desk: a pair its words keep at one depth is looked over, not turned from |
| 97 | direction |  | `c89b0f5` | desk: no turn told for one of two who face each other |
| 98 | mechanics |  | `bfc27ec` | desk: one seated on into a shot stands up over its feet there, whatever its keys held |
| 99 | wording | yes | `26a1404` | desk: a push or pull said to be shallow ("the pull-out is very shallow") goes so far |
| 100 | direction |  | `d0b3b39` | desk: a lateral dolly goes no further than keeps its people in frame, no faster than one who walks its way |
| 101 | direction |  | `2069af3` | desk: a single panned to its planned side though its aim, at nobody, meets a set piece |
| 102 | direction |  | `ae4fcc2` | desk: a camera stood where another shot's stands looks as near where it looks as keeps its subjects |
| 103 | direction | yes | `23576e9` | desk: a camera whose words keep a rail below the feet tilts further down until no piece hides them |
| 104 | direction |  | `504a04a` | desk: one of a pair opened to the audience that its shot's camera sees front-on turns back to a three-quarter |
| 105 | direction |  | `7146754` | desk: a push-in tight on the head and shoulders keeps the shoulders' joints in frame, not the mid-chest |
| 106 | direction |  | `f79794b` | desk: a still camera stood where another shot's stands holds its cast a body width inside its frame |
| 107 | mechanics | yes | `c7ed09b` | desk: one whose words lift only its forearm gestures with it, not a straight-armed reach |
| 108 | direction |  | `65883df` | desk: one who stands where it is facing otherwise than its shot's plan turns to face as planned |
| 109 | mechanics |  | `2442724` | desk: a look at a thing underfoot looks down ahead of the feet, and never turns the body round |
| 110 | direction | yes | `bfde2ba` | desk: a pair opened to the audience looks three-quarters to the lens where its words open the faces |
| 111 | wording | yes | `77862e6` | desk: a push or pull its words say barely moves is a very shallow one |
| 112 | direction | yes | `7e5e159` | desk: a look at another of the cast turns three-quarters to the lens where its words open the faces |
| 113 | mechanics |  | `9287815` | desk: a hand offered to one seated is held at its chest, not at its knee |
| 114 | direction |  | `e8d85f2` | desk: a camera that follows a walking single holds it on the side its plan puts it |
| 115 | mechanics | yes | `888d163` | desk: a hand held out to nobody, by one whose words lift only its forearm, is a gesture |
| 116 | mechanics | yes | `4c26b21` | desk: a trip its words hold to the end stays on its feet |
| 117 | wording | yes | `81c73ae` | desk: a push or pull its words say barely pulls goes a very shallow way |
| 118 | direction | yes | `9a0c317` | desk: a turn its words make three-quarters toward a side of the frame ends three-quarters to the camera |
| 119 | direction | yes | `d9c91c6` | desk: a face its words open to the camera looks no further than 45° below a camera above it |
| 120 | direction | yes | `89df39e` | desk: a full shot frames a prop its words place at a side of the frame |
| 121 | direction |  | `567fcc1` | desk: an over-the-shoulder's far one, square to the lens, turns three-quarters to its planned side |
| 122 | mechanics | yes | `a8706e6` | desk: a hugger looks level into what it hugs, its head on the cheek its words lay on it |
| 123 | direction |  | `072d935` | desk: an over-the-shoulder's far one turns three-quarters until the blocking turns it |
| 124 | mechanics |  | `dcb8572` | desk: one whose mark is on its seat stands up over its feet, not in the seat |
| 125 | direction | yes | `9faba1a` | desk: a face its words open to the camera opens with a body turned three-quarters to it, however far round its look |
| 126 | direction | yes | `6109b88` | desk: a camera keeping a rail below the feet tilts no more than 10° past its words to clear it |
| 127 | direction | yes | `a15241f` | desk: a walk its words keep to a step walks one step |
| 128 | direction |  | `e24ca1e` | desk: an over-the-shoulder's far one who sits there turns three-quarters before its seat is found |
| 129 | infrastructure |  | `2499285` | docs: keep the seated over-the-shoulder turn's code span on one line |
| 130 | mechanics |  | `a07d0c4` | desk: one holding a hand out to one seated steps in to a clasp with the elbows bent |
| 131 | direction |  | `8387ab3` | desk: one seated at a shot's start or end crosses the frame only on its feet |
| 132 | wording | yes | `dbf8f75` | desk: a shot's words standing its camera at another shot's own position match it |
| 133 | mechanics |  | `8d0eff6` | desk: a walk that has arrived stands where it stopped when a beat poses it to walk |
| 134 | mechanics |  | `e6ae683` | fix(desk): a trip lands chest to the bark, its legs out of what it falls against |
| 135 | direction |  | `e885c85` | fix(desk): a long lens's over-the-shoulder raised for room over the near head |
| 136 | mechanics |  | `4825fcb` | fix(desk): a seat's top is no near-upright face, as a trunk's flared foot is |
| 137 | direction | yes | `cc612ae` | fix(desk): one turned to its plan's side stands three-quarters, unless its words ask a profile |
| 138 | direction | yes | `a2f8738` | feat(desk): a single whose words keep props out of frame is swung round to where none shows |
| 139 | direction | yes | `f9ad9fb` | fix(desk): a walk its words keep to a step keeps to the travel they cap |
| 140 | direction | yes | `fa0f308` | fix(desk): a three-quarter turn the words make is given to one the blocking turns nowhere |
| 141 | mechanics |  | `0ffa916` | fix(desk): a trip's legs back it off what it falls against 0.3 m at most |
| 142 | direction |  | `e80cbcd` | fix(desk): one turned to its plan's side no further round than side-on to the audience |
| 143 | direction |  | `9bd40dc` | fix(desk): a kept-out prop is seen by sight lines, and swung out after the single's pan |
| 144 | direction |  | `43b3159` | fix(desk): a gesture carried on from a lowered stance keeps it across the cut |
| 145 | mechanics | yes | `4640cbf` | fix(desk): a hand the words keep close in is posed at the side, the forearm alone raised |
| 146 | direction |  | `e83fa7a` | fix(desk): a composed push-in takes none of the room its first frame gave away |
| 147 | wording | yes | `34c643e` | fix(desk): a torso pitched until it meets what it holds leans in |
| 148 | direction |  | `831025d` | fix(desk): a camera tilted where it stands keeps the room above each crown |
| 149 | mechanics |  | `727bc4e` | desk: one who walks turns once its walk arrives |
| 150 | mechanics |  | `737f758` | fix(desk): one helped up from a seat stands no nearer the helper than a bent-elbow clasp |
| 151 | direction |  | `0998ad1` | feat(desk): a check for figures that merge in a shot's picture |
| 152 | direction | yes | `97ee922` | fix(desk): a single is panned to where its words put it across the frame |
| 153 | direction |  | `b4c0e68` | fix(desk): the cuts after a camera stood where another shot's stands keep the side it carries |
| 154 | direction |  | `ce01e9c` | fix(desk): faces opened to the camera turn as far as the review reads three-quarters open |
| 155 | mechanics |  | `75bdf6b` | fix(desk): one holding a hand out to one it helps up holds on as both rise |
| 156 | direction |  | `6adb1d5` | fix(desk): a look switched on at a cut keeps the one before it on until the cut |
| 157 | direction |  | `d556257` | fix(desk): a look back at one nearly straight behind goes over the shoulder the camera sees |
| 158 | direction | yes | `9117c18` | fix(desk): a look given up where the words open the faces looks ahead, opened to the camera |
| 159 | direction | yes | `f96f9f5` | feat(desk): the shot results say who stands off where the words put them across the frame |
| 160 | direction | yes | `620b8cd` | feat(desk): the shot results tell of a prop that shows where the words keep props out |
| 161 | mechanics | yes | `9a2d037` | feat(desk): a half-crouch where the words ask for one, risen from with the feet down |
| 162 | direction | yes | `cc842a0` | feat(desk): a frame sized to the share of its height the words give the figures |
| 163 | mechanics |  | `d91a691` | fix(desk): a hug steps round what stands in its way, and up to the piece its beat turns to |
| 164 | direction | yes | `d77e41c` | fix(desk): a face its words open to the camera opens over the shoulder of a body in profile |
| 165 | direction | yes | `32d3a6c` | fix(desk): a face its words open to the camera turns out of the lens, not into it |
| 166 | direction | yes | `96b0875` | feat(desk): the shot results tell of a pair further apart than the frame its words size shows |
| 167 | direction | yes | `bc1b322` | fix(desk): a lowered face its words open looks no further than 30° below the lens |
| 168 | direction | yes | `e03bf9f` | fix(desk): a trip its words hold to the cut stays the shot's last pose, and the next shot carries on from it |
| 169 | direction |  | `19e67aa` | fix(desk): a beat's turn at a cut is made on the cut, not over the last frames of the shot before |
| 170 | direction | yes | `1aec470` | feat(desk): the shot results tell of a walk its words keep at one size coming at the lens, and of a matched camera turned off its match |
| 171 | mechanics |  | `ad9f6d6` | fix(desk): a hug carried on from the cast member's last shot on the same mark leans as far as it ended there |
| 172 | direction | yes | `4bf2ddc` | fix(desk): a three-quarter turn its words ask that ends square to the lens, or on its other side, turns out to its side |
| 173 | direction | yes | `30fffc0` | feat(desk): the shot results tell of a pair standing more or less apart than the widths of air its words keep |
| 174 | mechanics |  | `10809fc` | fix(desk): a half-crouch keeps the hips well above the knees, the shins near upright |
| 175 | direction | yes | `084878f` | feat(desk): a look its shot's words aim at another of the cast, blocked ahead, looks at that one |
| 176 | direction |  | `5a6b066` | fix(desk): a hug its shot frames with another of the cast is filmed as its plan has it, not along their line |
| 177 | direction | yes | `303a7cb` | fix(desk): a shot whose words open it on the last frame of the shot before continues that shot |
| 178 | direction | yes | `9467f9f` | fix(desk): two the words ask in profile are filmed as their plan has them, not along their line |
| 179 | direction | yes | `9d7a963` | fix(desk): a tight wide frames its figures larger, and a wide frames only the pieces one sentence names |
| 180 | direction |  | `39041f8` | feat(desk): the shot results say who hugs nothing, and where to stand at the nearest piece to hold |
| 181 | direction |  | `7e20200` | feat(desk): an over-the-shoulder says where its near one would stand to read as a shoulder |
| 182 | direction |  | `801f467` | fix(desk): a cut out of a push or a pull is not varied from where the move starts |
| 183 | direction |  | `12f6e99` | fix(desk): an over-the-shoulder says where its near one would stand only when it stands nearer the camera |
| 184 | direction | yes | `46b3c39` | fix(desk): the air a shot's words keep between two is closed no nearer than two may stand |
| 185 | direction | yes | `47cbeb5` | feat(desk): the shot results say which set piece its words keep out by name shows in the frame |
| 186 | direction |  | `98b1384` | fix(desk): an over-the-shoulder whose plan puts its far one in the centre looks at it there |
| 187 | direction | yes | `ebab930` | fix(desk): an eyeline its words send off a side of the frame goes off that side |
| 188 | direction | yes | `d93cfa9` | feat(desk): the shot results say when a walk ends on another surface than its words set it on |
| 189 | wording | yes | `50f566f` | fix(desk): a step of a kind, or one before a colon, keeps a walk to a step |
| 190 | assets |  | `2546cd9` | feat(desk): a footbridge's handrail stands as high on its cast as on an adult |
| 191 | direction | yes | `b9b060c` | feat(desk): a group its words put across the frame, and things beside it, panned nearest there |
| 192 | wording | yes | `94dc6ce` | fix(desk): step words keep their sentence's subject, not the one it watches |
| 193 | direction | yes | `315c7fc` | fix(desk): a single is not filmed down its line, and rail-below-the-feet words raise before they turn |
| 194 | direction | yes | `4e7a307` | feat(desk): a camera whose words keep one below another's feet rises until it does |
| 195 | direction | yes | `dba6d60` | feat(desk): a walk its words time arrives then |
| 196 | direction |  | `3145edc` | feat(desk): a walk that would leave a matched station's frame ends inside it |
| 197 | direction |  | `b23bf1c` | fix(desk): a pair facing each other down the set turns as its plan faces it |
| 198 | direction | yes | `8745013` | feat(desk): a station its shots each name stands back until it frames all their casts |
| 199 | direction | yes | `6139cff` | feat(desk): a still group a pan leaves far from its words' shares stands where it meets them |
| 200 | direction | yes | `d79f582` | fix(desk): a group stood where its words put it keeps its cast's crowns and feet in frame |
| 201 | wording | yes | `b02bed2` | feat(desk): a part of the way across the frame is a share of it |
| 202 | direction |  | `3768a27` | feat(desk): a walk that would end one of the cast in front of another ends clear of it |
| 203 | direction | yes | `88a1c9d` | fix(desk): things a shot's words list out of its frame are named when they show |
| 204 | mechanics |  | `7dd6805` | fix(desk): a stumble braces at 30°, its trailing foot low behind |
| 205 | direction | yes | `d8a180e` | fix(desk): a prop whose words ask a part of it whole is framed whole |
| 206 | mechanics |  | `6020cdf` | feat(armature): bones track a target with Track To, their up axis kept up |
| 207 | mechanics |  | `627b60a` | fix(desk): a person looks with the crown up, the neck half the way, over the shoulder from where it ends |
| 208 | direction | yes | `bfb1b64` | feat(desk): the plan's misses as a shot ends; one size for a pair, the share that fits a spread one |
| 209 | mechanics | yes | `e09fa30` | fix(desk): a root between the legs moves them; more words open a face or hold an arm out |
| 210 | mechanics |  | `a6cc5f8` | fix(desk): a clasp risen together lets go when either turns or looks away |
| 211 | mechanics |  | `bb5d2f3` | fix(desk): a trip leant in from its feet keeps its trailing boot on the ground |
| 212 | direction | yes | `096f866` | feat(desk): a shot's words that keep one at most a share of another's height say where it stands |
| 213 | mechanics | yes | `2daa845` | feat(desk): a reach nobody takes is held toward its look; a checked stride stands in a check |
| 214 | direction | yes | `9a0bc74` | feat(desk): a head the action turns turns after the cut; the line says a turned head; one stood off its surface is told where |
| 215 | mechanics | yes | `92ead63` | feat(desk): an arm its words raise an angle above the shoulder line is held that high |
| 216 | assets | yes | `8811679` | feat(desk): a prop is as long as its words make it, a footbridge never shorter than its stream |
| 217 | direction | yes | `a439f94` | feat(desk): the surface check hears a deck's words and offers to move a blocking piece one falls short of |
| 218 | wording | yes | `45aae2c` | fix(desk): a step its words measure is one, and travel kept only from the lens keeps nobody on a mark |
| 219 | mechanics | yes | `130525a` | fix(desk): a trip its words brace on the bark faces the tree it braces on |
| 220 | infrastructure |  | `397df52` | feat(desk): a check measured on the floor says its move as data |
| 221 | direction | yes | `2ca3365` | fix(desk): a walk ends on the surface its words name last, both boots on it |
| 222 | mechanics |  | `8d5f397` | fix(desk): a half crouch leans over its feet, not back on an invisible chair |
| 223 | direction |  | `37f063f` | fix(desk): a group's camera spends its tries on the spots a glance leaves open |
| 224 | direction |  | `0e378c8` | fix(desk): a shot opened on a still shot's last frame starts from its camera |
| 225 | direction |  | `6906350` | feat(desk): two standing in one place are told the move apart, as data too |
| 226 | wording | yes | `45894e5` | fix(desk): a rail kept whole below the feet does not frame the whole footbridge |
| 227 | direction |  | `a468989` | fix(desk): a pair's move spares the one held to the set |
| 228 | mechanics | yes | `4898f55` | fix(desk): a contact its words hold to the end keeps the hand offered |
| 229 | direction |  | `3fbab22` | fix(desk): faces left near the lens turn on to a three-quarter |
| 230 | direction | yes | `67676ea` | fix(desk): set pieces a shot's words keep out of frame are kept out like props |
| 231 | direction | yes | `5c972b9` | fix(desk): a face's profile asked of a look back over the shoulder is not the body's |
| 232 | direction | yes | `9bb0dd6` | fix(desk): a station its shots share stands back until their casts stand where their words put them |
| 233 | direction | yes | `23ff722` | fix(desk): an over-the-shoulder whose words keep its near head whole stands back until it is |
| 234 | mechanics | yes | `51780e6` | fix(desk): a trip its words pitch in leans in from its feet, its chest still on the bark |
| 235 | direction |  | `ccbf8c3` | fix(desk): a group stood for its shares turns its depth order round no further than it was |
| 236 | mechanics | yes | `15e0950` | fix(desk): nobody takes an offered hand the shot's words keep clear of whom it is offered to |
| 237 | mechanics | yes | `a8f9761` | feat(desk): one its shot's words freeze in fear stands in a freeze |
| 238 | mechanics |  | `047f928` | fix(desk): two who walk together are moved off a piece together, as far apart as blocked |
| 239 | mechanics | yes | `68e5bdc` | fix(desk): one its shot's words put down on one knee kneels, the gesture it was blocked in over the kneel |
| 240 | mechanics |  | `1a1478a` | fix(desk): a walk steps from a stand, never one stride slid along its way |
| 241 | wording | yes | `6fd75f1` | fix(desk): a contact its words hold through the middle and final frames keeps the hand offered |
| 242 | mechanics |  | `59e98bb` | fix(desk): a jump hops upright on near-straight legs, the head level |
| 243 | wording | yes | `80fcf9a` | fix(desk): a camera whose words let no part of a list with the sky into frame keeps the horizon above it |
| 244 | wording | yes | `236decb` | fix(desk): a trip whose words keep its body still holds its brace to the cut |
| 245 | mechanics |  | `a3fc23f` | fix(desk): a trip leant in from its feet rises out of the floor its lean sank it into |
| 246 | mechanics |  | `779b731` | fix(desk): a fear freeze holds its arms stiff, out and back from its sides |
| 247 | mechanics |  | `66569b5` | fix(desk): a clasp meets halfway between the two chests, both elbows bent |
| 248 | direction |  | `1d6c899` | fix(desk): a look blocked a beat after the cut is there at the cut |
| 249 | wording | yes | `256b9d9` | fix(desk): a side of the set a shot's words film from is no piece it frames |
| 250 | direction |  | `771dd39` | fix(desk): one only walked toward, or holding out a reach nobody takes, turns to face the plan |
| 251 | direction | yes | `dbf2395` | fix(desk): a look the words keep over the shoulder turns the head, round the shoulder the camera sees |
| 252 | direction | yes | `896d3a4` | fix(desk): a look the words keep off the lens at one out of the shot stays three-quarters off it |
| 253 | wording | yes | `39eb5c9` | fix(desk): one whose words check its stride, blocked in a stride that goes nowhere, stands in a check |
| 254 | infrastructure |  | `383e428` | refactor(desk): reach the hands of turned shots again through one helper |
| 255 | direction | yes | `0b51dbc` | fix(desk): a walk its words take out of the frame goes on out of its still camera's frame |
| 256 | direction |  | `b4e1f36` | fix(desk): tell no turn of one held to the set |
| 257 | wording | yes | `d086e85` | fix(desk): paws close to the sides keep the hands down |
| 258 | mechanics |  | `f7b61be` | fix(desk): carry a seat over gesture after gesture, and land a brace carried on with turns alone |
| 259 | direction |  | `4b1395d` | fix(desk): turn one to its planned side up to 30° past side-on to the audience |
| 260 | wording | yes | `d608a9f` | fix(desk): a palm softly offered gestures with the forearm |
| 261 | mechanics | yes | `371fc85` | fix(desk): a look the words keep to the head turns no body round |
| 262 | mechanics | yes | `c96c491` | fix(desk): open on the clasp the words join from frame one |
| 263 | wording | yes | `8532b5e` | fix(desk): a boot's landing sets nobody down |
| 264 | wording | yes | `0884f24` | fix(desk): paws against the thighs keep a talk's hands down |
| 265 | wording | yes | `2a5909b` | fix(desk): a palm-up paw at chest height gestures with the forearm |
| 266 | direction | yes | `328c789` | feat(desk): an over-the-shoulder its words cut the near head out of |
| 267 | direction | yes | `3c52c54` | fix(desk): frame a prop the words pull the camera back for |
| 268 | mechanics |  | `e272883` | fix(desk): stand a foot at a deck's edge on the deck |
| 269 | direction |  | `70bdb0b` | fix(desk): a kept step steps toward the next walk and carries to the shots after it |
| 270 | direction |  | `9aa8f66` | feat(desk): two walking abreast whose plan crosses them side by side are told to walk in single file |
| 271 | direction |  | `8de2248` | feat(desk): the shot results say who sits on nothing, and where a seat stands |
| 272 | wording | yes | `306977b` | fix(desk): a softly bent elbow lifts only the forearm, and an offer kept clear is a gesture |
| 273 | wording | yes | `ce8f242` | fix(desk): a half-step its words give is half a step's travel, not none |
| 274 | wording | yes | `3cf063a` | fix(desk): both boots on the same board open one standing |
| 275 | direction |  | `572b00e` | fix(desk): an over-the-shoulder that cuts its near head tilts down to the far one |
| 276 | direction |  | `d290922` | fix(desk): a shot opened on the shot before's last frame starts the cast where it left them |
| 277 | direction |  | `2997ead` | fix(desk): carry only a step given to a walk that went nowhere |
| 278 | wording | yes | `55219bd` | fix(desk): a shot whose words drop the camera to knee height stands it low |
| 279 | wording | yes | `9e56325` | fix(desk): "back over the LEFT shoulder" is a look over the shoulder too |
| 280 | wording | yes | `241140e` | fix(desk): "only her head turns a little" keeps the look to the head |
| 281 | wording | yes | `80157f7` | fix(desk): a walk's end at "the right third" in the action is a share too |
| 282 | infrastructure |  | `7c3e69b` | docs(desk): rewrap the lines the docs check flags |
| 283 | infrastructure |  | `a5043a2` | docs(desk): say where the clipping checks stop |
| 284 | infrastructure |  | `6805509` | fix(lint): the assignments eslint flags as unused, which kept main's CI red |
