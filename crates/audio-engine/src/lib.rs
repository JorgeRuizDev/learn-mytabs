//! A dynamically sized bank. Each slot belongs to one physical string.
use std::f32::consts::TAU;
pub mod convolver;
mod fx;
mod ir;
pub mod rack;

/// Enough for the low E of a bass to reach past 4 kHz.
const MODES: usize = 112;
const TAIL: usize = 32;
#[derive(Default, Clone, Copy)]
struct Mode {
    // Complex amplitude contains phase as well as velocity. Retuning only changes the rotation.
    x: f32,
    y: f32,
    real: f32,
    imag: f32,
    ratio: f32,
    /// Amplitude decay without anyone touching the string, in nepers per second.
    loss: f32,
    /// The same, added by a finger, hand or pick that rests on it.
    grip: f32,
    /// And by the finger that touches the node of a harmonic.
    node: f32,
    radius: f32,
    twin: bool,
    /// From velocity to displacement: one over the ratio.
    under: f32,
    partial: f32,
    sensor: f32,
    target: f32,
}

impl Mode {
    fn tune(&mut self, step: f32) {
        let w = step * self.ratio;
        if w > 0.94 * TAU * 0.5 {
            self.x = 0.0;
            self.y = 0.0;
        }
        let (s, c) = w.sin_cos();
        self.real = c * self.radius;
        self.imag = s * self.radius;
    }
}

/// Who touches a sounding string, and so how it goes quiet.
#[derive(Clone, Copy, PartialEq)]
pub enum Touch {
    /// The palm and the fingers stop it.
    Hand,
    /// The fretting finger loosens and leaves while the music goes on elsewhere.
    Lift,
    /// The finger stays down: an arpeggio runs into itself.
    Ring,
    /// The pick rests on the string just before the next stroke.
    Pick,
}

/// A two-pole low-pass: the coil against the capacitance of the cable.
#[derive(Clone, Copy, Default)]
struct Coil {
    b: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Coil {
    fn tune(&mut self, rate: f32, hz: f32, q: f32) {
        let (sin, cos) = (TAU * hz.min(rate * 0.4) / rate).sin_cos();
        let alpha = sin / (2.0 * q);
        let a0 = 1.0 + alpha;
        self.b = (1.0 - cos) * 0.5 / a0;
        self.a1 = -2.0 * cos / a0;
        self.a2 = (1.0 - alpha) / a0;
    }

    fn run(&mut self, x: f32) -> f32 {
        let y = self.b * x + self.z1;
        self.z1 = 2.0 * self.b * x - self.a1 * y + self.z2;
        self.z2 = self.b * x - self.a2 * y;
        y
    }
}

/// A stroke whose pick has already landed on the string.
#[derive(Clone, Copy)]
struct Pluck {
    hz: f32,
    fret: f32,
    pick: Pick,
    seed: u32,
    program: u8,
    /// The note ended before the string was even released.
    cut: Option<Touch>,
}

/// The ends of a real string give a little and it turns as it swings, so no
/// partial has a perfect node at the pickup or under the pick.
fn blur(x: f32, floor: f32) -> f32 {
    (x * x + floor).sqrt().copysign(x)
}

/// A finger that touches the string at one of its nodes. Everything that moves
/// there dies, and the partials that stand still are the harmonic.
#[derive(Clone, Copy)]
struct Node {
    /// The string is touched at one part in so many.
    part: f32,
    /// How firmly, in nepers per second, and for how long.
    weight: f32,
    seconds: f32,
    /// Where the pick strikes, and its force against a plain note.
    place: f32,
    force: f32,
}

impl Node {
    /// The kind and the interval above the string travel with the technique.
    fn of(technique: u32, program: u8) -> Option<Self> {
        let (kind, semitones) = ((technique >> 8) & 7, (technique >> 12) & 63);
        let is_plain = kind == 0 && (program == 31 || technique & 4 != 0);
        let part = if is_plain {
            2.0
        } else {
            (semitones as f32 / 12.0).exp2().round()
        };
        if part < 2.0 || (kind == 0 && !is_plain) {
            return None;
        }
        // Midway between two nodes, the pick drives the harmonic the most
        let between = 0.5 / part;
        let (weight, seconds, place, force) = match kind {
            // The thumb brushes the string as the pick leaves it: the root is still there
            3 => (1500.0, 0.0019, between, 1.3 * part.sqrt()),
            5 => (900.0, 0.0018, between, part.sqrt()),
            // The other hand hits the string over the node
            4 => (800.0, 0.022, 0.2_f32.min(between), 0.75 * part.sqrt()),
            2 | 6 => (800.0, 0.028, between, part.sqrt()),
            _ => (800.0, 0.04, 0.16_f32.min(between), 0.9 * part.sqrt()),
        };
        Some(Self {
            part,
            weight,
            seconds,
            place,
            force,
        })
    }
}

/// Skin or nail along the string. Over a wound one, each turn of the winding
/// is a tooth, so the noise has a pitch that follows the speed of the hand.
#[derive(Clone, Copy, Default)]
struct Scrape {
    left: usize,
    level: f32,
    target: f32,
    tune: f32,
    damp: f32,
    low: f32,
    band: f32,
}

impl Scrape {
    fn next(&mut self, noise: f32) -> f32 {
        if self.left == 0 {
            self.target = 0.0;
        } else {
            self.left -= 1;
        }
        self.level += (self.target - self.level) * 0.004;
        self.low += self.tune * self.band;
        let high = noise - self.low - self.damp * self.band;
        self.band += self.tune * high;
        self.band * self.level
    }

    fn is_heard(&self) -> bool {
        self.left > 0 || self.level > 1e-6
    }
}

/// Force of a fret against the string in a slide, next to the pick.
const KNOCK: f32 = 0.135;

/// A fixed number in -1..1 for each combination, so a string keeps its character.
fn quirk(a: u32, b: u32) -> f32 {
    let mut h = a.wrapping_mul(0x9e37_79b1) ^ b.wrapping_mul(0x85eb_ca77);
    h ^= h >> 15;
    h = h.wrapping_mul(0xc2b2_ae3d);
    h ^= h >> 13;
    h = h.wrapping_mul(0x27d4_eb2f);
    h ^= h >> 16;
    h as f32 / u32::MAX as f32 * 2.0 - 1.0
}

#[derive(Clone, Copy)]
struct Pickup {
    kind: u32,
    blend: f32,
}

impl Default for Pickup {
    fn default() -> Self {
        Self {
            kind: 0,
            blend: 0.5,
        }
    }
}

impl Pickup {
    fn sensitivity(self, n: f32, position: f32, scale: f32) -> f32 {
        let response = |center: f32| {
            let center = (center * scale).min(0.96);
            let angle = std::f32::consts::PI * n;
            let width = if self.kind == 2 { 0.021 } else { 0.009 };
            let aperture = angle * width * scale;
            let coil = blur((angle * center).sin(), 0.035) * aperture.sin() / aperture;
            // Reverse polarity and reverse winding cancel common-mode noise.
            // The string signals add, with a notch from the coil separation.
            if self.kind == 2 {
                coil * (angle * 0.026 * scale).cos() * 1.15
            } else {
                coil
            }
        };
        if self.kind == 0 && self.blend == 0.5 {
            return response(position);
        }
        let bridge = response(0.075);
        let neck = response(0.235);
        bridge + (neck - bridge) * self.blend
    }
}

#[derive(Clone, Copy)]
struct StringVoice {
    modes: [Mode; MODES],
    count: usize,
    step: f32,
    target: f32,
    glide: usize,
    level: f32,
    wait: usize,
    /// How long before the stroke the pick lands on the string.
    rest: usize,
    next: Option<Pluck>,
    /// What still sounds of the previous note under the new one.
    tail: [Mode; TAIL],
    tail_count: usize,
    touch: Option<Touch>,
    press: f32,
    press_step: f32,
    pressed: usize,
    coil: Coil,
    /// How near the string is to a loud amplifier, and the partial that it prefers.
    feedback: f32,
    singer: f32,
    /// How long the finger stays on the node of a harmonic.
    node_left: usize,
    /// A harmonic without its kind is written where it sounds, an octave over the string.
    octave: f32,
    scrape: Scrape,
    magnet: f32,
    force: f32,
    noise: u32,
    noise_gain: f32,
    noise_decay: f32,
    noise_filter: f32,
    noise_color: f32,
    contact: f32,
    contact_rate: f32,
    slap: bool,
    pickup: Pickup,
    pickup_position: f32,
    scale: f32,
    acoustic: bool,
    is_bass: bool,
    technique: u32,
    rack: usize,
    last_noise: f32,
    age: usize,
    #[cfg(any(test, target_arch = "wasm32"))]
    muted: bool,
}

impl Default for StringVoice {
    fn default() -> Self {
        Self {
            modes: [Mode::default(); MODES],
            count: 0,
            step: 0.0,
            target: 0.0,
            glide: 0,
            level: 1.0,
            wait: 0,
            rest: 0,
            next: None,
            tail: [Mode::default(); TAIL],
            tail_count: 0,
            touch: None,
            press: 0.0,
            press_step: 0.0,
            pressed: 0,
            coil: Coil::default(),
            feedback: 0.0,
            singer: 2.0,
            node_left: 0,
            octave: 1.0,
            scrape: Scrape::default(),
            magnet: 0.0,
            force: 0.0,
            noise: 1,
            noise_gain: 0.0,
            noise_decay: 0.0,
            noise_filter: 0.0,
            noise_color: 0.0,
            contact: 0.0,
            contact_rate: 0.0,
            slap: false,
            pickup: Pickup::default(),
            pickup_position: 0.0,
            scale: 1.0,
            acoustic: false,
            is_bass: false,
            technique: 0,
            rack: 0,
            last_noise: 0.0,
            age: 0,
            #[cfg(any(test, target_arch = "wasm32"))]
            muted: false,
        }
    }
}

#[derive(Clone, Copy)]
pub struct Pick {
    /// Position along the *open* scale, measured from the bridge.
    pub position: f32,
    pub pickup: f32,
    pub strength: f32,
    pub palm: f32,
}

impl Default for Pick {
    fn default() -> Self {
        Self {
            position: 0.145,
            pickup: 0.19,
            strength: 0.75,
            palm: 0.0,
        }
    }
}

const LANES: usize = 4;
type Lane = [f32; LANES];

/// The modes of one string side by side, so that four advance at a time.
struct Bank {
    x: [Lane; MODES / LANES],
    y: [Lane; MODES / LANES],
    real: [Lane; MODES / LANES],
    imag: [Lane; MODES / LANES],
    sensor: [Lane; MODES / LANES],
    shift: [Lane; MODES / LANES],
    count: usize,
}

impl Bank {
    fn load(modes: &[Mode]) -> Self {
        let empty = [[0.0; LANES]; MODES / LANES];
        let mut bank = Self {
            x: empty,
            y: empty,
            real: empty,
            imag: empty,
            sensor: empty,
            shift: empty,
            count: modes.len().div_ceil(LANES),
        };
        for (i, m) in modes.iter().enumerate() {
            let (k, l) = (i / LANES, i % LANES);
            bank.x[k][l] = m.x;
            bank.y[k][l] = m.y;
            bank.real[k][l] = m.real;
            bank.imag[k][l] = m.imag;
            bank.sensor[k][l] = m.sensor;
            bank.shift[k][l] = m.sensor * m.under;
        }
        bank
    }

    fn store(&self, modes: &mut [Mode]) {
        for (i, m) in modes.iter_mut().enumerate() {
            m.x = self.x[i / LANES][i % LANES];
            m.y = self.y[i / LANES][i % LANES];
        }
    }

    /// Velocity and displacement at the pickup, and one sample forward.
    #[inline(always)]
    fn next(&mut self) -> (f32, f32) {
        let (mut sum, mut shift) = ([0.0; LANES], [0.0; LANES]);
        for k in 0..self.count.min(MODES / LANES) {
            let (x, y) = (self.x[k], self.y[k]);
            let (real, imag) = (self.real[k], self.imag[k]);
            let (sensor, under) = (self.sensor[k], self.shift[k]);
            for l in 0..LANES {
                sum[l] += x[l] * sensor[l];
                shift[l] += y[l] * under[l];
                self.x[k][l] = x[l] * real[l] - y[l] * imag[l];
                self.y[k][l] = x[l] * imag[l] + y[l] * real[l];
            }
        }
        (sum.iter().sum(), shift.iter().sum())
    }
}

impl StringVoice {
    fn wind(&mut self, rate: f32) {
        let (hz, q) = if self.is_bass {
            // Few turns and a preamplifier next to them: less is lost in the cable
            (5200.0, 0.8)
        } else if self.pickup.kind == 2 {
            (2700.0, 0.95)
        } else {
            (3300.0, 0.95)
        };
        self.coil.tune(rate, hz, q);
    }

    /// A loud amplifier shakes the string and gives back part of what it loses.
    /// A long note sustains, and little by little one of its harmonics takes over.
    fn sing(&mut self, rate: f32, frames: usize) {
        if self.feedback <= 0.0 || self.touch.is_some() || self.next.is_some() || self.node_left > 0
        {
            return;
        }
        let seconds = self.age as f32 / rate;
        let near = ((seconds - 0.35) / 1.2).clamp(0.0, 1.0) * self.feedback;
        if near <= 0.0 {
            return;
        }
        let time = frames as f32 / rate;
        for m in &mut self.modes[..self.count] {
            let f = self.step * m.ratio * rate / TAU;
            // The speaker hardly gives anything over some kHz
            let reach = near / (1.0 + (f / 1400.0).powi(2));
            let size = m.x.hypot(m.y);
            let mut push = 0.75 * m.loss * reach;
            if m.partial == self.singer && !m.twin {
                // It grows until the amplifier has no more to give
                let room = 1.0 - size / (0.1 * self.force).max(1e-9);
                push = (m.loss + 2.2) * reach * room.clamp(0.0, 1.0);
            }
            let gain = (push * time).exp();
            m.x *= gain;
            m.y *= gain;
        }
    }

    fn lay(&mut self, rate: f32, touch: Touch) {
        for m in &mut self.modes[..self.count] {
            // Losses under the touch start from what the last one left.
            m.loss += m.grip * self.press;
            let f = self.step * m.ratio * rate / TAU;
            m.grip = match touch {
                Touch::Hand => 44.0 + 0.024 * f.min(4000.0),
                Touch::Lift => 15.0 + 0.016 * f.min(4000.0),
                Touch::Ring => 0.15,
                Touch::Pick => 215.0 + 0.05 * f.min(3000.0),
            };
        }
        let seconds = match touch {
            Touch::Hand => 0.014,
            Touch::Lift => 0.03,
            Touch::Ring => 0.05,
            Touch::Pick => 0.0025,
        };
        self.press = 0.0;
        self.press_step = 1.0 / (seconds * rate);
        self.pressed = 0;
        self.touch = Some(touch);
    }

    /// The pick lets the string go.
    fn release(&mut self, rate: f32, open: f32, pluck: Pluck) {
        let v = self;
        let Pluck {
            hz,
            fret,
            pick,
            seed,
            program,
            ..
        } = pluck;
        let length_ratio = (fret / 12.0).exp2();
        let open = open.clamp(20.0, 880.0);
        // Approximate gauge from the open pitch, including basses and reentrant tunings.
        let gauge = (110.0 / open).clamp(0.35, 3.5);
        let nylon = program == 24;
        let bass = (32..=37).contains(&program);
        let acoustic = matches!(program, 24 | 25 | 32);
        // The page works out which steel-string parts no pick could play
        let flesh = v.technique & (1 << 31) != 0;
        let finger = flesh || matches!(program, 24 | 26 | 32 | 33 | 35);
        let fretless = program == 35;
        let node = Node::of(v.technique, program);
        let harmonic = node.is_some();
        let octave = if harmonic && (v.technique >> 8) & 7 == 0 {
            0.5
        } else {
            1.0
        };
        let hz = hz * octave;
        let slap = matches!(program, 36 | 37) || v.technique & 32 != 0;
        let dead = v.technique & 2 != 0;
        let character = open as u32 * 64 + fret as u32;
        // Air and internal friction, from the measured decay of each partial.
        // The body of an acoustic guitar takes the energy out of the strings, so its
        // notes fall fast from the start. Measured in records, as those of the bass.
        let (still, rub) = if nylon {
            (1.6, 0.0060)
        } else if acoustic && !bass {
            (1.9, 0.0052)
        } else if bass {
            (0.75, 0.0036)
        } else {
            (0.32, 0.0021)
        };
        // The pick pushes the string to the other side on the way up.
        let way = if v.technique & 128 != 0 { -1.0 } else { 1.0 };
        let pop = program == 37;
        let position = if pop {
            pick.position * 1.6
        } else {
            pick.position
        };
        // A player never strikes twice in the same way: a reproducible spread of
        // force and pick position per note keeps repeated notes from sounding stamped.
        let mut chance = seed.max(1) ^ 0x9e37_79b9;
        let mut vary = || {
            chance ^= chance << 13;
            chance ^= chance >> 17;
            chance ^= chance << 5;
            (chance as f32 / u32::MAX as f32) * 2.0 - 1.0
        };
        let (spread_force, spread_place, spread_beat) = (vary(), vary(), vary());
        let position = position * (1.0 + 0.11 * spread_place);
        let pos = match node {
            Some(node) => node.place * (1.0 + 0.08 * spread_place),
            None => (position.clamp(0.035, 0.35) * length_ratio).min(0.94),
        };
        let pickup_position = pick.pickup.clamp(0.035, 0.28);
        let strength =
            (pick.strength * (1.0 + if bass { 0.22 } else { 0.13 } * spread_force)).clamp(0.0, 1.0);
        let mute = if dead { 1.0 } else { pick.palm.clamp(0.0, 1.0) };
        let stiffness = (if nylon { 0.000009 } else { 0.000049 * gauge }) * length_ratio.powi(2);
        let step = TAU * hz / rate;
        // A hard pluck stretches the string: the pitch starts a few cents sharp
        // and settles as the vibration loses energy (tension modulation).
        let sharp = if dead || harmonic {
            0.0
        } else {
            strength
                * strength
                * (1.0 - 0.8 * pick.palm.clamp(0.0, 1.0))
                * if nylon {
                    0.0012
                } else if bass {
                    0.0042
                } else {
                    0.0026
                }
        };
        let gain = 0.19 * strength.powf(1.25) * if dead { 0.32 } else { 1.0 };
        let gain = gain * node.map_or(1.0, |node| node.force);
        let noise = if dead {
            0.4
        } else if harmonic {
            0.03
        } else if pop {
            0.74
        } else if slap {
            0.52
        } else if finger {
            // The fingertip rubs the thick winding as it lets go
            if bass {
                0.14
            } else if acoustic {
                // The skin and the nail against a string that nothing filters
                if nylon {
                    1.4
                } else {
                    4.5
                }
            } else {
                0.025
            }
        } else {
            0.055
        };
        let color = if slap {
            9100.0
        } else if acoustic && finger {
            2600.0
        } else if bass || acoustic {
            7000.0
        } else if finger {
            2400.0
        } else {
            6900.0
        };
        let contact_time = if slap {
            0.00012
        } else if finger {
            0.00088
        } else {
            0.00032
        };
        // The same length of string picked again keeps what the pick did not stop.
        let before = *v;
        let kept = before.count > 0 && (before.step / step - 1.0).abs() < 0.004;
        *v = StringVoice {
            coil: if before.count > 0 {
                before.coil
            } else {
                Coil::default()
            },
            feedback: if dead || mute > 0.0 { 0.0 } else { v.feedback },
            // The place in the room decides it: the octave, the fifth above it or two octaves
            singer: [2.0, 3.0, 4.0][(character % 3) as usize],
            node_left: node.map_or(0, |node| (node.seconds * rate) as usize),
            octave,
            scrape: if before.count > 0 {
                before.scrape
            } else {
                Scrape::default()
            },
            // A bass string swings farther from its magnet for its size
            magnet: if acoustic {
                0.0
            } else if bass {
                0.9
            } else {
                2.2
            },
            force: gain,
            step: step * (1.0 + sharp) * if fretless { 0.989 } else { 1.0 },
            target: step,
            glide: if fretless {
                (rate * 0.038) as usize
            } else if sharp > 0.0 {
                (rate * 0.07) as usize
            } else {
                0
            },
            noise: seed.max(1),
            noise_gain: gain * strength * noise,
            noise_decay: (-(if slap {
                340.0
            } else if acoustic {
                170.0
            } else {
                690.0
            }) / rate)
                .exp(),
            noise_color: 1.0 - (-TAU * color / rate).exp(),
            contact_rate: 1.0 - (-1.0 / (contact_time * rate)).exp(),
            pickup: v.pickup,
            pickup_position,
            scale: length_ratio,
            rack: v.rack,
            slap,
            acoustic,
            is_bass: bass,
            #[cfg(any(test, target_arch = "wasm32"))]
            muted: mute >= 0.5,
            ..StringVoice::default()
        };
        if !acoustic {
            v.wind(rate);
        }
        // Triangular initial displacement, converted to velocity at the pickup.
        // Model the finite width of the pick and pickup with a soft spectral rolloff.
        // The flesh of a finger is wide and soft: it leaves out the high partials.
        let (soft, hard) = if pop {
            (1500.0, 11500.0)
        } else if slap {
            (1500.0, 6500.0)
        } else if fretless {
            (400.0, 350.0)
        } else if bass && finger {
            (380.0, 700.0)
        } else if bass {
            (650.0, 1300.0)
        } else if acoustic && finger {
            (800.0, 1200.0)
        } else if acoustic {
            // Nothing between the string and the air: no coil and no speaker
            (2600.0, 3900.0)
        } else if finger {
            (1500.0, 1800.0)
        } else {
            (1500.0, 3900.0)
        };
        let cutoff = (soft + hard * strength * strength) / (1.0 + 1.9 * mute);
        for (i, m) in v.modes.iter_mut().enumerate() {
            let n = (i + 1) as f32;
            m.partial = n;
            m.ratio = n * ((1.0 + stiffness * n * n) / (1.0 + stiffness)).sqrt();
            m.under = 1.0 / m.ratio;
            let f = hz * m.ratio;
            if f >= rate * 0.46 || f > if slap || acoustic { 14000.0 } else { 10000.0 } {
                break;
            }
            m.sensor = if acoustic {
                1.0
            } else {
                v.pickup.sensitivity(n, pickup_position, length_ratio)
            };
            m.target = m.sensor;
            let shape = blur((TAU * 0.5 * n * pos).sin(), 0.012);
            let response = 1.0 / (1.0 + (f / cutoff).powi(2));
            // Every partial finds its own way out through the neck and bridge.
            let own = (0.32 * quirk(character, i as u32)).exp();
            let short = if fret > 0.0 { hz / 1000.0 } else { 0.0 };
            let edge = n * std::f32::consts::PI * 0.036 * length_ratio;
            m.loss = (still + rub * f / (1.0 + f / 9000.0) + 1.5 * short * short)
                * own
                * if fretless {
                    1.4
                } else {
                    1.0
                }
                // The palm rests next to the bridge: it holds the high partials,
                // which move there, much more than the low ones.
                + mute * (13.0 + 82.0 * edge.min(1.57).sin().powi(2))
                + if dead { 60.0 + 0.03 * f } else { 0.0 };
            m.node = node.map_or(0.0, |node| {
                node.weight * (std::f32::consts::PI * n / node.part).sin().powi(2)
            });
            m.radius = (-(m.loss + m.node) / rate).exp();
            // The pick never leaves exactly the same corner in the string.
            let uneven = 1.0 + (0.05 + 0.012 * n).min(0.3) * quirk(seed, 977 + i as u32);
            m.y = -gain * way * shape * response * uneven / (n * (pos * (1.0 - pos)).sqrt());
            m.x = 0.0;
            m.tune(v.step);
            v.count += 1;
        }
        // Each partial vibrates in two planes with slightly different pitch and
        // loss. The pair beats slowly and decays in two stages, as real strings do.
        if !dead {
            let pairs = v.count.min(8).min(MODES - v.count);
            for i in 0..pairs {
                let mut twin = v.modes[i];
                let own = quirk(character, 131 + i as u32);
                let beat = (0.35 + 0.22 * (i as f32) + 0.2 * spread_beat) * (1.0 + 0.5 * own);
                let share = 0.24 + 0.12 * own;
                twin.twin = true;
                twin.ratio += beat / hz.max(20.0);
                twin.loss *= if acoustic { 0.35 } else { 0.6 };
                twin.radius = (-(twin.loss + twin.node) / rate).exp();
                twin.y *= share;
                twin.tune(v.step);
                v.modes[i].y *= 1.0 - share;
                v.modes[v.count] = twin;
                v.count += 1;
            }
        }
        // The pick takes half of the vibration with it, or all of it when the
        // finger has moved to another fret. That half dies away under the new
        // note instead of stopping dead.
        let share = if kept { 0.5 } else { 1.0 };
        let fade = (-85.0 / rate).exp();
        v.tail_count = before.count.min(TAIL);
        for (tail, old) in v.tail.iter_mut().zip(&before.modes[..v.tail_count]) {
            *tail = *old;
            tail.x *= share * before.level * before.contact;
            tail.y *= share * before.level * before.contact;
            tail.real *= fade;
            tail.imag *= fade;
        }
        if kept {
            for old in &before.modes[..before.count] {
                let same = |m: &&mut Mode| m.partial == old.partial && m.twin == old.twin;
                if let Some(m) = v.modes[..v.count].iter_mut().find(same) {
                    m.x += old.x * before.level * (1.0 - share);
                    m.y += old.y * before.level * (1.0 - share);
                }
            }
        }
    }
}

pub struct Guitar {
    rate: f32,
    strings: Vec<StringVoice>,
    open: Vec<f32>,
}

impl Guitar {
    pub fn new(rate: f32, tuning: &[f32]) -> Self {
        assert!((8000.0..=192000.0).contains(&rate));
        Self {
            rate,
            strings: vec![StringVoice::default(); tuning.len()],
            open: tuning.to_vec(),
        }
    }

    pub fn pluck(&mut self, index: usize, fret: f32, pick: Pick, seed: u32) {
        let Some(&open) = self.open.get(index) else {
            return;
        };
        self.attack(index, open * (fret / 12.0).exp2(), fret, pick, seed, 27);
    }

    pub fn set_pickup(&mut self, index: usize, kind: u32, blend: f32) {
        let Some(v) = self.strings.get_mut(index) else {
            return;
        };
        if kind > 2 || !blend.is_finite() {
            return;
        }
        v.pickup = Pickup {
            kind,
            blend: blend.clamp(0.0, 1.0),
        };
        if !v.acoustic && v.count > 0 {
            v.wind(self.rate);
            for mode in &mut v.modes[..v.count] {
                mode.target = v
                    .pickup
                    .sensitivity(mode.partial, v.pickup_position, v.scale);
            }
        }
    }

    pub fn set_technique(&mut self, index: usize, flags: u32) {
        if let Some(v) = self.strings.get_mut(index) {
            v.technique = flags;
        }
    }

    /// From 0, an amplifier that the string does not hear, to 1. For the next stroke on.
    pub fn set_feedback(&mut self, index: usize, amount: f32) {
        if let Some(v) = self.strings.get_mut(index) {
            v.feedback = if amount.is_finite() {
                amount.clamp(0.0, 1.0)
            } else {
                0.0
            };
        }
    }

    /// The next stroke on this string releases it after so many samples. The
    /// pick only rests on it for the last ones, and until then it sounds on.
    pub fn set_wait(&mut self, index: usize, frames: usize, rest: usize) {
        if let Some(v) = self.strings.get_mut(index) {
            v.wait = frames.min((self.rate * 0.2) as usize);
            v.rest = rest;
        }
    }

    /// The sounding frequency can include capo, transposition or a bend.
    pub fn attack(&mut self, index: usize, hz: f32, fret: f32, pick: Pick, seed: u32, program: u8) {
        let Some(v) = self.strings.get_mut(index) else {
            return;
        };
        if !(0.0..=48.0).contains(&fret)
            || ![pick.position, pick.pickup, pick.strength, pick.palm]
                .iter()
                .all(|n| n.is_finite())
            || !(8.0..=12000.0).contains(&hz)
            || hz >= self.rate * 0.46
        {
            return;
        }
        let pluck = Pluck {
            hz,
            fret,
            pick,
            seed,
            program,
            cut: None,
        };
        if v.wait > 0 {
            v.next = Some(pluck);
            // The previous note ended just to start this one: nobody stops the string.
            if v.touch.is_some() && v.pressed < (self.rate * 0.02) as usize {
                v.touch = None;
                v.press = 0.0;
                v.level = 1.0;
                for m in &mut v.modes[..v.count] {
                    m.radius = (-m.loss / self.rate).exp();
                    m.tune(v.step);
                }
            }
        } else {
            v.release(self.rate, self.open[index], pluck);
        }
    }

    pub fn slide(&mut self, index: usize, fret: f32, frames: usize) {
        if let Some(&open) = self.open.get(index) {
            self.retune(index, open * (fret / 12.0).exp2(), frames);
        }
    }

    pub fn retune(&mut self, index: usize, hz: f32, frames: usize) {
        let Some(v) = self.strings.get_mut(index) else {
            return;
        };
        if let Some(next) = &mut v.next {
            if (8.0..=12000.0).contains(&hz) && hz < self.rate * 0.46 {
                next.hz = hz;
            }
            return;
        }
        if v.count == 0 || !(8.0..self.rate * 0.46).contains(&hz) {
            return;
        }
        v.target = TAU * hz * v.octave / self.rate;
        v.glide = frames.max(1);
    }

    pub fn connect(&mut self, index: usize, hz: f32) -> bool {
        let Some(v) = self.strings.get_mut(index) else {
            return false;
        };
        if v.count == 0 || v.level < 0.03 || v.next.is_some() {
            return false;
        }
        // A preceding note-off may have started to stop the string already.
        v.level = 1.0;
        v.touch = None;
        v.press = 0.0;
        v.age = 0;
        v.node_left = 0;
        let hz = hz * v.octave;
        // A finger that hammers down, or that pulls the string as it leaves,
        // sets it moving again, and more softly than a pick.
        let up = TAU * hz / self.rate > v.step;
        let push = v.force * if up { 0.3 } else { 0.38 };
        let place = if up { 0.47 } else { 0.8 };
        let own = v.noise;
        for (i, m) in v.modes[..v.count].iter_mut().enumerate() {
            m.radius = (-m.loss / self.rate).exp();
            if !m.twin {
                let n = m.partial;
                let soft = 1.0 / (1.0 + (hz * n / 1900.0).powi(2));
                let uneven = 1.0 + 0.25 * quirk(own, i as u32);
                m.y -= push * soft * uneven * (TAU * 0.5 * n * place).sin() / n;
            }
        }
        v.noise_gain = v.noise_gain.max(push * 0.02);
        v.target = TAU * hz / self.rate;
        v.glide = (self.rate * 0.003).max(1.0) as usize;
        true
    }

    /// A sliding finger lands on the next fret. The string hits it and turns
    /// bright: in real takes, what sounds between 1.5 and 3 kHz rises 15 to 30 dB
    /// and rings on, and the body of the note loses less than 1 dB.
    pub fn cross_fret(&mut self, index: usize, hz: f32, force: f32) {
        let frames = (self.rate * 0.0006) as usize;
        self.retune(index, hz, frames);
        let Some(v) = self.strings.get_mut(index) else {
            return;
        };
        if v.count == 0 || v.next.is_some() || !force.is_finite() {
            return;
        }
        // The heavy string of a bass lands on the fret with much less of a snap
        // and on an acoustic no pickup listens to it from so near
        let knock = KNOCK
            * if v.acoustic {
                0.12
            } else if v.is_bass {
                0.3
            } else {
                1.0
            };
        let (own, hit) = (v.noise, knock * v.force * force.clamp(0.0, 2.0));
        for (i, m) in v.modes[..v.count].iter_mut().enumerate() {
            let f = hz * m.partial;
            // The finger takes part of the highs that were there
            let keep = 1.0 - (0.01 + 0.4 * f * f / (f * f + 4e6)) * force.min(1.0);
            m.x *= keep;
            m.y *= keep;
            if !m.twin {
                let shape = (f / 900.0).min(1.0) / (1.0 + (f / 2300.0).powi(2));
                m.y -= hit
                    * shape
                    * (0.6 + 0.4 * quirk(own, 300 + i as u32))
                    * if quirk(own, 600 + i as u32) > 0.0 {
                        1.0
                    } else {
                        -1.0
                    };
            }
        }
    }

    /// The hand moves along a string that it touches, at so many meters per second.
    pub fn scrape(&mut self, index: usize, speed: f32, seconds: f32, level: f32) {
        if ![speed, seconds, level].iter().all(|x| x.is_finite()) {
            return;
        }
        let Some(&open) = self.open.get(index) else {
            return;
        };
        let v = &mut self.strings[index];
        // Turns of about a third of a millimeter, and thicker ones on a bass
        let is_wound = open < 170.0;
        let turn = if open < 70.0 { 0.0005 } else { 0.00034 };
        let hz = if is_wound { speed / turn } else { 5200.0 };
        let hz = hz.clamp(500.0, 6500.0).min(self.rate * 0.15);
        v.scrape.tune = 2.0 * (TAU * 0.5 * hz / self.rate).sin();
        v.scrape.damp = if is_wound { 0.35 } else { 1.2 };
        let weight = if is_wound { 1.0 } else { 0.22 };
        v.scrape.target = 0.011 * weight * level.clamp(0.0, 2.0) * speed.clamp(0.0, 4.0).sqrt();
        v.scrape.left = (seconds.clamp(0.0, 0.5) * self.rate) as usize;
    }

    pub fn damp(&mut self, index: usize, touch: Touch) {
        if let Some(v) = self.strings.get_mut(index) {
            if let Some(next) = &mut v.next {
                next.cut = Some(touch);
            } else if v.count > 0 && v.touch != Some(touch) {
                v.lay(self.rate, touch);
            }
        }
    }

    /// Whether the string sounds or is about to.
    pub fn is_alive(&self, index: usize) -> bool {
        self.strings
            .get(index)
            .is_some_and(|v| v.count > 0 || v.next.is_some())
    }

    pub fn render(&mut self, out: &mut [f32]) {
        Self::mix(self.rate, &self.open, &mut self.strings, out);
    }

    pub fn render_one(&mut self, index: usize, out: &mut [f32]) -> bool {
        let Some(v) = self.strings.get_mut(index) else {
            out.fill(0.0);
            return false;
        };
        let open = &self.open[index..=index];
        Self::mix(self.rate, open, std::slice::from_mut(v), out);
        v.count > 0 || v.next.is_some()
    }

    fn mix(rate: f32, open: &[f32], strings: &mut [StringVoice], out: &mut [f32]) {
        out.fill(0.0);
        for (v, &open) in strings.iter_mut().zip(open) {
            if v.count == 0 && v.next.is_none() {
                continue;
            }
            // Limit retuning to a small control window, including the exact end of a slide.
            let mut offset = 0;
            while offset < out.len() {
                let mut len = out.len() - offset;
                if let Some(next) = v.next {
                    if v.wait == 0 {
                        v.release(rate, open, next);
                        if let Some(touch) = next.cut {
                            v.lay(rate, touch);
                        }
                    } else if v.touch == Some(Touch::Pick) {
                        len = len.min(v.wait);
                    } else if v.wait <= v.rest {
                        v.lay(rate, Touch::Pick);
                        len = len.min(v.wait);
                    } else {
                        len = len.min(v.wait - v.rest);
                    }
                }
                if v.node_left > 0 {
                    len = len.min(v.node_left);
                }
                let is_pressing = v.touch.is_some() && v.press < 1.0;
                if v.glide > 0 || is_pressing {
                    len = len.min(16);
                    if v.glide > 0 {
                        len = len.min(v.glide);
                        v.step += (v.target - v.step) * len as f32 / v.glide as f32;
                        v.glide -= len;
                    }
                    if is_pressing {
                        v.press = (v.press + v.press_step * len as f32).min(1.0);
                    }
                    for mode in &mut v.modes[..v.count] {
                        if is_pressing {
                            let node = if v.node_left > 0 { mode.node } else { 0.0 };
                            let loss = mode.loss + mode.grip * v.press + node;
                            mode.radius = (-loss / rate).exp();
                        }
                        mode.tune(v.step);
                    }
                }
                if v.touch == Some(Touch::Hand) {
                    len = len.min(128);
                }
                let is_moving = v.modes[..v.count]
                    .iter()
                    .any(|m| (m.target - m.sensor).abs() > 1e-4);
                if is_moving {
                    len = len.min(16);
                    let step = 1.0 - (-180.0 * len as f32 / rate).exp();
                    for m in &mut v.modes[..v.count] {
                        m.sensor += (m.target - m.sensor) * step;
                    }
                }
                // A hand that has settled closes on the last of the sound.
                let fade = if v.touch == Some(Touch::Hand) && v.pressed > (rate * 0.045) as usize {
                    (-420.0 / rate).exp()
                } else {
                    1.0
                };
                v.pressed += len;
                if v.next.is_some() {
                    v.wait = v.wait.saturating_sub(len);
                }
                let mut bank = Bank::load(&v.modes[..v.count]);
                let mut tail = Bank::load(&v.tail[..v.tail_count]);
                for (i, sample) in out[offset..offset + len].iter_mut().enumerate() {
                    let (mut sum, mut shift) = bank.next();
                    let mut scraped = 0.0;
                    if v.slap && v.age + offset + i == (rate * 0.0032) as usize {
                        // The string strikes the fretboard shortly after the thumb.
                        v.noise_gain *= 2.8;
                    }
                    if v.noise_gain > 1e-6 || v.scrape.is_heard() {
                        v.noise ^= v.noise << 13;
                        v.noise ^= v.noise >> 17;
                        v.noise ^= v.noise << 5;
                        let noise = (v.noise as i32) as f32 / i32::MAX as f32;
                        v.noise_filter += v.noise_color * (noise - v.noise_filter);
                        // The top of the guitar gives back a dull thump, and a pickup only the edge
                        let rubbed = if v.acoustic {
                            v.noise_filter
                        } else {
                            v.noise_filter - v.last_noise
                        };
                        sum += rubbed * v.noise_gain;
                        v.last_noise = v.noise_filter;
                        v.noise_gain *= v.noise_decay;
                        if v.scrape.is_heard() {
                            scraped = v.scrape.next(noise);
                        }
                    }
                    v.contact += (1.0 - v.contact) * v.contact_rate;
                    sum = sum * v.contact + scraped;
                    if v.tail_count > 0 {
                        let (old, old_shift) = tail.next();
                        sum += old;
                        shift += old_shift;
                    }
                    if !v.acoustic {
                        // The field is stronger near the magnet: the string is heard
                        // louder as it swings in. This mixes its partials together.
                        let shift = (v.magnet * shift).clamp(-0.6, 0.9);
                        sum = v.coil.run(sum * (1.0 + shift + 0.4 * shift * shift));
                    }
                    *sample += sum * v.level;
                    v.level *= fade;
                }
                bank.store(&mut v.modes[..v.count]);
                tail.store(&mut v.tail[..v.tail_count]);
                if v.node_left > 0 {
                    v.node_left -= len;
                    if v.node_left == 0 {
                        // The finger leaves the node and the harmonic rings on alone
                        for m in &mut v.modes[..v.count] {
                            m.radius = (-(m.loss + m.grip * v.press) / rate).exp();
                            m.tune(v.step);
                        }
                    }
                }
                offset += len;
            }
            v.age += out.len();
            v.sing(rate, out.len());
            if v.age > (rate * 0.11) as usize {
                v.tail_count = 0;
            }
            // Retire inaudible partials before they enter the subnormal range.
            // Preserve order so the result does not depend on swap-removal.
            let floor = if v.touch.is_some() { 1e-11 } else { 1e-16 };
            let mut active = 0;
            for i in 0..v.count {
                let m = v.modes[i];
                if m.x * m.x + m.y * m.y > floor {
                    if active != i {
                        v.modes[active] = m;
                    }
                    active += 1;
                }
            }
            v.count = active;
            if v.level < 1e-5 || v.age > (rate * 12.0) as usize {
                v.count = 0;
            }
        }
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
mod ensemble;
#[cfg(any(test, target_arch = "wasm32"))]
mod resonance;
#[cfg(any(test, target_arch = "wasm32"))]
mod wasm;

#[cfg(test)]
mod tests {
    use super::*;

    fn level(g: &mut Guitar, ms: usize) -> f32 {
        let mut out = vec![0.0; 48 * ms];
        g.render(&mut out);
        (out.iter().map(|x| x * x).sum::<f32>() / out.len() as f32).sqrt()
    }

    #[test]
    fn bass_attacks_harmonic_and_pickups_change_the_sound() {
        let render = |program, flags, kind, blend| {
            let mut guitar = Guitar::new(48000.0, &[82.41]);
            guitar.set_technique(0, flags);
            guitar.set_pickup(0, kind, blend);
            guitar.attack(0, 82.41, 0.0, Pick::default(), 1729, program);
            let mut out = [0.0; 2048];
            guitar.render(&mut out);
            assert!(out.iter().all(|x| x.is_finite()));
            assert!(out.iter().any(|x| x.abs() > 0.001));
            out
        };
        let mut bass = Vec::new();
        for program in 32..=37 {
            let voice = render(program, 0, 0, 0.5);
            assert!(!bass.contains(&voice));
            bass.push(voice);
        }
        assert_ne!(render(27, 0, 1, 0.0), render(27, 0, 1, 1.0));
        assert_ne!(render(27, 0, 1, 0.0), render(27, 0, 2, 0.0));
        assert_eq!(render(24, 0, 1, 0.0), render(24, 0, 2, 1.0));
    }

    #[test]
    fn a_new_fret_starts_without_a_step_and_the_old_note_fades_under_it() {
        let mut g = Guitar::new(48000.0, &[82.40689]);
        let mut one = [0.0; 1];
        g.pluck(0, 0.0, Pick::default(), 42);
        let mut last = 0.0;
        let mut widest: f32 = 0.0;
        for i in 0..4800 {
            g.render(&mut one);
            if i > 960 {
                widest = widest.max((one[0] - last).abs());
            }
            last = one[0];
        }
        let silent = Pick {
            strength: 0.02,
            ..Pick::default()
        };
        g.pluck(0, 3.0, silent, 42);
        g.render(&mut one);
        assert!((one[0] - last).abs() <= 1.5 * widest);
        let early = level(&mut g, 5);
        assert!(early > 0.01);
        level(&mut g, 60);
        // Only the new note is left, as if nothing had sounded before
        let mut fresh = Guitar::new(48000.0, &[82.40689]);
        fresh.pluck(0, 3.0, silent, 42);
        level(&mut fresh, 65);
        let (after, alone) = (level(&mut g, 20), level(&mut fresh, 20));
        assert!(
            (after - alone).abs() < early / 50.0,
            "{after} {alone} {early}"
        );
    }

    #[test]
    fn a_strummed_chord_keeps_sounding_until_the_pick_reaches_each_string() {
        let mut g = Guitar::new(48000.0, &[110.0, 146.8, 196.0]);
        let strum = |g: &mut Guitar| {
            for i in 0..3 {
                g.damp(i, Touch::Hand);
                g.set_wait(i, 576 + 150 * i, 96);
                g.pluck(i, 2.0, Pick::default(), 9 + i as u32);
            }
        };
        strum(&mut g);
        level(&mut g, 250);
        let sounding = level(&mut g, 50);
        strum(&mut g);
        let quietest = (0..8).map(|_| level(&mut g, 5)).fold(f32::MAX, f32::min);
        assert!(quietest > 0.5 * sounding, "{quietest} {sounding}");
    }

    #[test]
    fn the_pick_stops_the_string_before_the_next_stroke() {
        let mut g = Guitar::new(48000.0, &[110.0]);
        g.set_wait(0, 576, 576);
        g.pluck(0, 0.0, Pick::default(), 5);
        assert_eq!(level(&mut g, 12), 0.0);
        let sounding = level(&mut g, 200);
        g.set_wait(0, 576, 576);
        g.pluck(0, 2.0, Pick::default(), 6);
        level(&mut g, 9);
        let rest = level(&mut g, 3);
        assert!(rest < 0.3 * sounding && rest > 0.0);
        assert!(level(&mut g, 100) > 0.7 * sounding);
    }

    #[test]
    fn a_note_goes_quiet_according_to_who_touches_it() {
        let after = |touch: Option<Touch>| {
            let mut g = Guitar::new(48000.0, &[196.0]);
            g.pluck(0, 0.0, Pick::default(), 5);
            level(&mut g, 300);
            if let Some(touch) = touch {
                g.damp(0, touch);
            }
            level(&mut g, 60);
            (level(&mut g, 40), level(&mut g, 100))
        };
        let (free, ring, lift, hand) = (
            after(None),
            after(Some(Touch::Ring)),
            after(Some(Touch::Lift)),
            after(Some(Touch::Hand)),
        );
        assert!(free.0 > ring.0 && ring.0 > 2.0 * lift.0 && lift.0 > 4.0 * hand.0);
        assert!(ring.1 > 0.6 * free.1);
        // The hand does stop the string in the end
        let mut g = Guitar::new(48000.0, &[196.0]);
        g.pluck(0, 0.0, Pick::default(), 5);
        level(&mut g, 300);
        g.damp(0, Touch::Hand);
        level(&mut g, 100);
        assert!(!g.is_alive(0));
    }

    #[test]
    fn a_note_that_ends_while_the_pick_rests_does_not_hang() {
        let mut g = Guitar::new(48000.0, &[196.0]);
        g.set_wait(0, 576, 576);
        g.pluck(0, 0.0, Pick::default(), 5);
        g.damp(0, Touch::Hand);
        assert!(g.is_alive(0));
        assert!(level(&mut g, 40) > 0.0);
        level(&mut g, 120);
        assert!(!g.is_alive(0));
    }

    /// Level of one partial of a string at 110 Hz, some time after the stroke
    fn partial(technique: u32, n: f32) -> f32 {
        let mut g = Guitar::new(48000.0, &[110.0]);
        g.set_technique(0, technique);
        g.attack(0, 110.0, 0.0, Pick::default(), 5, 30);
        level(&mut g, 60);
        let mut out = vec![0.0; 9600];
        g.render(&mut out);
        let (mut a, mut b) = (0.0, 0.0);
        for (i, x) in out.iter().enumerate() {
            let window = 1.0 - (TAU * i as f32 / 9600.0).cos();
            let angle = TAU * 110.0 * n * i as f32 / 48000.0;
            a += x * window * angle.cos();
            b += x * window * angle.sin();
        }
        a.hypot(b) / 4800.0
    }

    #[test]
    fn a_harmonic_keeps_just_the_partials_that_stand_still_under_the_finger() {
        for (interval, part) in [(12, 2.0), (19, 3.0), (24, 4.0), (28, 5.0)] {
            let natural = 4 | 1 << 8 | interval << 12;
            let rings = partial(natural, part);
            assert!(rings > 0.002, "{part}: {rings}");
            // The magnet adds a little of their sums and differences, no root
            assert!(partial(natural, 1.0) < 0.02 * rings);
            assert!(partial(natural, part + 1.0) < 0.05 * rings);
        }
    }

    #[test]
    fn a_pinch_squeals_over_its_root() {
        let pinch = 4 | 3 << 8 | 24 << 12;
        let squeal = partial(pinch, 4.0);
        let root = partial(pinch, 1.0);
        assert!(
            squeal > 1.5 * root && root > 0.02 * squeal,
            "{squeal} {root}"
        );
        assert!(squeal > partial(0, 4.0));
    }

    #[test]
    fn a_loud_amplifier_sustains_a_long_note_and_stays_bounded() {
        let after = |feedback: f32, ms: usize| {
            let mut g = Guitar::new(48000.0, &[196.0]);
            g.set_feedback(0, feedback);
            g.pluck(0, 5.0, Pick::default(), 5);
            let first = level(&mut g, 200);
            // In blocks, as in the player
            for _ in 0..ms / 4 {
                level(&mut g, 4);
            }
            level(&mut g, 200) / first
        };
        assert!(after(1.0, 4000) > 4.0 * after(0.0, 4000));
        assert!(after(1.0, 10000) < 1.0);
        // A hand still stops it
        let mut g = Guitar::new(48000.0, &[196.0]);
        g.set_feedback(0, 1.0);
        g.pluck(0, 5.0, Pick::default(), 5);
        for _ in 0..500 {
            level(&mut g, 4);
        }
        g.damp(0, Touch::Hand);
        level(&mut g, 200);
        assert!(level(&mut g, 50) < 1e-4);
    }

    #[test]
    fn a_scrape_is_heard_and_ends() {
        let mut g = Guitar::new(48000.0, &[110.0]);
        let soft = Pick {
            strength: 0.01,
            ..Pick::default()
        };
        g.pluck(0, 0.0, soft, 5);
        level(&mut g, 50);
        let before = level(&mut g, 30);
        g.scrape(0, 1.0, 0.05, 1.0);
        level(&mut g, 10);
        let during = level(&mut g, 30);
        level(&mut g, 60);
        assert!(during > 3.0 * before, "{during} {before}");
        assert!(level(&mut g, 30) < 1.2 * before);
    }

    #[test]
    fn all_frets_survive_extreme_parameters() {
        let mut g = Guitar::new(
            44100.0,
            &[
                329.63, 246.94, 196.0, 146.83, 110.0, 82.41, 61.74, 46.25, 34.65,
            ],
        );
        for fret in 0..=24 {
            for index in 0..g.strings.len() {
                g.pluck(
                    index,
                    fret as f32,
                    Pick {
                        position: 0.035,
                        pickup: 0.24,
                        strength: 1.0,
                        palm: 0.0,
                    },
                    index as u32,
                );
                g.slide(index, (24 - fret) as f32, 739);
            }
            let mut b = [0.0; 1024];
            g.render(&mut b);
            assert!(b.iter().all(|s| s.is_finite()));
        }
    }

    /// Level of the note `at` seconds after the stroke, in dB.
    fn level_at(program: u8, technique: u32, at: f32) -> f32 {
        let mut g = Guitar::new(48000.0, &[110.0]);
        g.set_technique(0, technique);
        g.attack(0, 110.0, 0.0, Pick::default(), 7, program);
        let mut skipped = vec![0.0; (at * 48000.0) as usize];
        g.render(&mut skipped);
        let mut out = [0.0; 4800];
        g.render(&mut out);
        10.0 * (out.iter().map(|x| x * x).sum::<f32>() / 4800.0).log10()
    }

    #[test]
    fn acoustic_notes_fall_from_the_start_as_in_records() {
        let fall = |program, technique| {
            level_at(program, technique, 0.03) - level_at(program, technique, 0.4)
        };
        for (program, technique) in [(24, 0), (25, 0), (25, 1 << 31)] {
            let fall = fall(program, technique);
            assert!((4.0..16.0).contains(&fall), "{program}: {fall}");
        }
        assert!(fall(27, 0) < fall(25, 0));
    }
}
