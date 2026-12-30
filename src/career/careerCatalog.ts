import {
  CAREER_TOTAL_LEVELS,
  LEVELS_PER_STAGE,
  type CareerActivityType,
  type CareerBossSpec,
  type CareerLevelSpec,
  type CareerStageSpec,
  type PilotRankSpec,
  type StageId,
} from '../../shared/CareerContracts';

export const PILOT_RANKS: readonly PilotRankSpec[] = [
  { index: 0, name: 'Flight Cadet', minStars: 0, badgeColor: '#94a3b8', rewardNote: 'Standard livery equipped' },
  { index: 1, name: 'Coastal Wingman', minStars: 15, badgeColor: '#38bdf8', rewardNote: 'Pacific Blue cosmetic unlocked' },
  { index: 2, name: 'Archipelago Pilot', minStars: 35, badgeColor: '#2dd4bf', rewardNote: 'Stage badge upgraded' },
  { index: 3, name: 'Alpine Officer', minStars: 60, badgeColor: '#a3e635', rewardNote: 'Sunset Ace cosmetic unlocked' },
  { index: 4, name: 'Fleet Squadron Lead', minStars: 95, badgeColor: '#fbbf24', rewardNote: 'Arctic Stealth cosmetic unlocked' },
  { index: 5, name: 'Storm Ace', minStars: 135, badgeColor: '#fb923c', rewardNote: 'Crimson Wing cosmetic unlocked' },
  { index: 6, name: 'Apex Legend', minStars: 170, badgeColor: '#f472b6', rewardNote: 'Final Career Legend Emblem' },
];

export const CAREER_STAGES: readonly CareerStageSpec[] = [
  {
    id: 'stage-1',
    number: 1,
    name: 'Coastal Flight Academy',
    shortName: 'COASTAL ACADEMY',
    levelStart: 1,
    levelEnd: 10,
    biome: 'coast',
    sortie: 'ocean-strike',
    timeOfDayHours: 14.6,
    humidity: 0.48,
    turbidity: 2.0,
    departureKind: 'seaside-runway',
    departureLabel: 'Seaside Runway',
    themeGradient: ['#0c4a6e', '#38bdf8'],
    accentHex: '#38bdf8',
    summary: 'Clear coastal skies, seaside cliffs, friendly navigation, and your first boss patrol.',
    bossName: 'IRON GULL',
    unlockCosmeticLiveryIndex: 1,
  },
  {
    id: 'stage-2',
    number: 2,
    name: 'Tropical Archipelago',
    shortName: 'ARCHIPELAGO',
    levelStart: 11,
    levelEnd: 20,
    biome: 'archipelago',
    sortie: 'ocean-strike',
    timeOfDayHours: 15.15,
    humidity: 0.72,
    turbidity: 2.6,
    departureKind: 'island-airfield',
    departureLabel: 'Island Airfield',
    themeGradient: ['#0f766e', '#2dd4bf'],
    accentHex: '#2dd4bf',
    summary: 'Turquoise lagoons, winding island passages, offshore rigs, and tighter timed loops.',
    bossName: 'REEF VIPER',
    unlockCosmeticLiveryIndex: null,
  },
  {
    id: 'stage-3',
    number: 3,
    name: 'Himalayan Passage',
    shortName: 'HIMALAYAN PASS',
    levelStart: 21,
    levelEnd: 30,
    biome: 'himalaya',
    sortie: 'sunset-canyon',
    timeOfDayHours: 16.0,
    humidity: 0.42,
    turbidity: 2.1,
    departureKind: 'mountain-runway',
    departureLabel: 'Mountain Runway',
    themeGradient: ['#1e3a5f', '#cbd5e1'],
    accentHex: '#e2e8f0',
    summary: 'Towering snow ridges, high mountain valleys, readable pass gates, and ridge patrol aces.',
    bossName: 'SUMMIT CONDOR',
    unlockCosmeticLiveryIndex: 2,
  },
  {
    id: 'stage-4',
    number: 4,
    name: 'Ocean Carrier Zone',
    shortName: 'CARRIER ZONE',
    levelStart: 31,
    levelEnd: 40,
    biome: 'carrier',
    sortie: 'ocean-strike',
    timeOfDayHours: 16.45,
    humidity: 0.68,
    turbidity: 3.2,
    departureKind: 'carrier-deck',
    departureLabel: 'Carrier Deck Launch',
    themeGradient: ['#1e3a8a', '#f59e0b'],
    accentHex: '#fbbf24',
    summary: 'Open sea fleet formations, dramatic carrier launch, armored escorts, and sea command boss.',
    bossName: 'AEGIS TITAN',
    unlockCosmeticLiveryIndex: 3,
  },
  {
    id: 'stage-5',
    number: 5,
    name: 'Storm Highlands',
    shortName: 'STORM HIGHLANDS',
    levelStart: 41,
    levelEnd: 50,
    biome: 'storm',
    sortie: 'sunset-canyon',
    timeOfDayHours: 17.28,
    humidity: 0.94,
    turbidity: 5.4,
    departureKind: 'storm-climb',
    departureLabel: 'Storm Climb Departure',
    themeGradient: ['#334155', '#f97316'],
    accentHex: '#fb923c',
    summary: 'Dramatic cloud cover, shifting highland crosswinds, fair visibility cues, and storm boss.',
    bossName: 'TEMPEST SPECTRE',
    unlockCosmeticLiveryIndex: 4,
  },
  {
    id: 'stage-6',
    number: 6,
    name: 'Apex Frontier',
    shortName: 'APEX FRONTIER',
    levelStart: 51,
    levelEnd: 60,
    biome: 'frontier',
    sortie: 'sunset-canyon',
    timeOfDayHours: 17.28,
    humidity: 0.52,
    turbidity: 4.5,
    departureKind: 'advanced-airfield',
    departureLabel: 'Advanced Airfield',
    themeGradient: ['#312e81', '#ec4899'],
    accentHex: '#f472b6',
    summary: 'Futuristic frontier airfield uniting every navigation, endurance, and boss skill for the finale.',
    bossName: 'APEX SOVEREIGN',
    unlockCosmeticLiveryIndex: null,
  },
];

const STAGE_BOSSES: Readonly<Record<StageId, CareerBossSpec>> = {
  'stage-1': {
    id: 'boss-s1',
    code: 'S-01',
    name: 'IRON GULL',
    title: 'Coastal Patrol Leader',
    introText: 'S-01 IRON GULL enters the bay! Track its sweep, clear escorts, and watch for phase shifts.',
    accentHex: '#38bdf8',
    maxHealth: 240,
    phaseCount: 3,
    phaseNames: ['Coastal Sweep', 'Escort Call', 'Final Break'],
    escortCount: 1,
    isFinalBoss: false,
  },
  'stage-2': {
    id: 'boss-s2',
    code: 'S-02',
    name: 'REEF VIPER',
    title: 'Lagoon Interceptor',
    introText: 'S-02 REEF VIPER locks onto your tail! Use flares [X] when missile warnings sound.',
    accentHex: '#2dd4bf',
    maxHealth: 300,
    phaseCount: 3,
    phaseNames: ['Lagoon Loop', 'Salvo Run', 'Crest Dash'],
    escortCount: 2,
    isFinalBoss: false,
  },
  'stage-3': {
    id: 'boss-s3',
    code: 'S-03',
    name: 'SUMMIT CONDOR',
    title: 'High-Altitude Ace',
    introText: 'S-03 SUMMIT CONDOR patrols above the peaks. Manage energy and stay clear of ridge walls.',
    accentHex: '#e2e8f0',
    maxHealth: 360,
    phaseCount: 3,
    phaseNames: ['Ridge Guard', 'Flank Pair', 'Apex Dive'],
    escortCount: 2,
    isFinalBoss: false,
  },
  'stage-4': {
    id: 'boss-s4',
    code: 'S-04',
    name: 'AEGIS TITAN',
    title: 'Carrier Strike Commander',
    introText: 'S-04 AEGIS TITAN guards the armada! Silence the escorts and push through three strike phases.',
    accentHex: '#fbbf24',
    maxHealth: 420,
    phaseCount: 3,
    phaseNames: ['Fleet Screen', 'Deck Launch', 'Last Stand'],
    escortCount: 3,
    isFinalBoss: false,
  },
  'stage-5': {
    id: 'boss-s5',
    code: 'S-05',
    name: 'TEMPEST SPECTRE',
    title: 'Stormfront Phantom',
    introText: 'S-05 TEMPEST SPECTRE hunts in highland crosswinds. Steady your aim through three storm phases.',
    accentHex: '#fb923c',
    maxHealth: 480,
    phaseCount: 3,
    phaseNames: ['Cloud Ambush', 'Gale Volley', 'Eye of Storm'],
    escortCount: 3,
    isFinalBoss: false,
  },
  'stage-6': {
    id: 'boss-s6',
    code: 'S-06',
    name: 'APEX SOVEREIGN',
    title: 'Frontier Command Ace',
    introText: 'Final encounter: S-06 APEX SOVEREIGN! Survive all four phases to complete Career Mode.',
    accentHex: '#f472b6',
    maxHealth: 560,
    phaseCount: 4,
    phaseNames: ['Frontier Gate', 'Wingman Surge', 'Command Break', 'Final Showdown'],
    escortCount: 3,
    isFinalBoss: true,
  },
};

interface LevelBlueprint {
  readonly name: string;
  readonly activity: CareerActivityType;
  readonly start: string;
  readonly route: string;
  readonly delta: string;
  readonly objective: string;
  readonly bonus: string;
  readonly gates: number;
  readonly targets: number;
  readonly enemies: number;
  readonly timeLimit: number | null;
  readonly endurance: number | null;
  readonly checkpoints: readonly number[];
}

const STAGE_BLUEPRINTS: Readonly<Record<StageId, readonly LevelBlueprint[]>> = {
  'stage-1': [
    { name: 'Seaside Takeoff', activity: 'departure', start: 'Academy Seaside Runway', route: 'Straight departure over the calm shoreline toward 3 wide coastal gates', delta: 'Introduces the playable seaside departure sequence and gentle climb-out', objective: 'Complete takeoff & fly through 3 coastal gates', bonus: 'Finish with ≥85% hull', gates: 3, targets: 0, enemies: 0, timeLimit: 110, endurance: null, checkpoints: [2] },
    { name: 'Lighthouse Loop', activity: 'gates', start: 'North Cliff Approach', route: '4 wide arc gates curving around the main coastal headland', delta: 'Adds smooth turning gates after straight departure flight', objective: 'Fly through all 4 coastal loop gates', bonus: 'Clear in under 65 s', gates: 4, targets: 0, enemies: 0, timeLimit: 115, endurance: null, checkpoints: [2] },
    { name: 'Harbor Recon', activity: 'exploration', start: 'Academy Bay East', route: 'Survey the harbor coastline through 3 marker gates and 1 floating buoy target', delta: 'Introduces your first stationary coastal target alongside gates', objective: 'Clear 3 gates & disable 1 harbor target', bonus: 'Accuracy ≥50%', gates: 3, targets: 1, enemies: 0, timeLimit: 120, endurance: null, checkpoints: [2] },
    { name: 'Cliffside Breeze', activity: 'timed-route', start: 'West Sea Stack', route: '5 brisk checkpoint gates hugging the seaside cliffs', delta: 'Adds a fair countdown clock for your first timed route', objective: 'Clear 5 cliff gates before time runs out', bonus: 'Keep ≥20 s remaining', gates: 5, targets: 0, enemies: 0, timeLimit: 95, endurance: null, checkpoints: [3] },
    { name: 'Breakwater Patrol', activity: 'intercept', start: 'South Buoy Line', route: 'Intercept 2 slow training drones circling outside the bay', delta: 'Introduces moving airborne drone targets with gentle pacing', objective: 'Down 2 coastal patrol drones', bonus: 'Finish with ≥80% hull', gates: 0, targets: 0, enemies: 2, timeLimit: 140, endurance: null, checkpoints: [] },
    { name: 'Oil Platform Check', activity: 'strike', start: 'Outer Channel', route: 'Line up on 2 offshore targets in open blue water', delta: 'Combines cannon & strike missile (ASM) attacks on naval targets', objective: 'Destroy 2 offshore targets', bonus: 'Use no more than 2 ASMs', gates: 0, targets: 2, enemies: 1, timeLimit: 150, endurance: null, checkpoints: [] },
    { name: 'Precision Ring Run', activity: 'precision', start: 'Academy Tower Pass', route: '6 slightly narrower rings stepping gently over the bay', delta: 'Tightens gate radius to build smooth rudder/roll control', objective: 'Thread all 6 precision rings', bonus: 'No hull damage taken', gates: 6, targets: 0, enemies: 0, timeLimit: 115, endurance: null, checkpoints: [3] },
    { name: 'Cadet Endurance', activity: 'endurance', start: 'Coastal Holding Zone', route: 'Stay airborne smoothly over the bay against 2 patrolling drones', delta: 'First endurance hold test combining dodging and speed control', objective: 'Stay airborne 55 s & down 1 escort', bonus: 'Finish with ≥75% hull', gates: 0, targets: 0, enemies: 2, timeLimit: 120, endurance: 55, checkpoints: [] },
    { name: 'Bay Graduation', activity: 'mixed', start: 'Academy Airspace', route: '4 coastal gates leading directly into 2 offshore targets and 2 drones', delta: 'Combines gates, targets, and drones together before the boss', objective: 'Clear 4 gates & 2 offshore targets', bonus: 'Clear in under 95 s', gates: 4, targets: 2, enemies: 2, timeLimit: 155, endurance: null, checkpoints: [2] },
    { name: 'Boss: Iron Gull', activity: 'boss', start: 'Outer Academy Bay', route: '3-phase duel against S-01 IRON GULL over open coastal water', delta: 'Stage finale boss encounter with phase transitions and escort', objective: 'Defeat S-01 IRON GULL (3 phases)', bonus: 'Finish with ≥65% hull', gates: 0, targets: 0, enemies: 1, timeLimit: 240, endurance: null, checkpoints: [] },
  ],
  'stage-2': [
    { name: 'Lagoon Lift-Off', activity: 'departure', start: 'Island Airfield Strip', route: 'Island runway takeoff arching across twin tropical lagoons', delta: 'New island airfield departure starting near Stage 1 Lv 8–9 pace', objective: 'Complete island departure & clear 4 gates', bonus: 'Finish with ≥80% hull', gates: 4, targets: 0, enemies: 1, timeLimit: 120, endurance: null, checkpoints: [2] },
    { name: 'Coral Atoll Weave', activity: 'gates', start: 'East Lagoon Entry', route: '5 sweeping S-curves weaving between volcanic island shoulders', delta: 'Introduces alternating left-right island slalom turns', objective: 'Navigate all 5 atoll gates', bonus: 'Clear in under 68 s', gates: 5, targets: 0, enemies: 0, timeLimit: 110, endurance: null, checkpoints: [3] },
    { name: 'Cove Scout', activity: 'exploration', start: 'North Reef Rim', route: '4 island scout gates plus 2 harbor supply rigs', delta: 'Adds two-target surface strikes inside winding lagoon lanes', objective: 'Clear 4 gates & destroy 2 targets', bonus: 'Accuracy ≥50%', gates: 4, targets: 2, enemies: 1, timeLimit: 145, endurance: null, checkpoints: [2] },
    { name: 'Tradewind Sprint', activity: 'timed-route', start: 'West Cay Marker', route: '6 fast island gates with generous mid-course checkpoint', delta: 'Faster timed course adding gentle ocean breeze sway', objective: 'Complete 6 lagoon gates before timeout', bonus: 'Keep ≥20 s remaining', gates: 6, targets: 0, enemies: 0, timeLimit: 92, endurance: null, checkpoints: [3] },
    { name: 'Skiff Raiders', activity: 'intercept', start: 'Central Atoll', route: 'Chase down 3 agile drones darting across the turquoise channel', delta: 'Steps up aerial combat from 2 to 3 coordinated fighters', objective: 'Down 3 island raider drones', bonus: 'Finish with ≥75% hull', gates: 0, targets: 0, enemies: 3, timeLimit: 155, endurance: null, checkpoints: [] },
    { name: 'Rig Clearing', activity: 'strike', start: 'South Oil Basin', route: 'Strike 3 naval targets guarded by 2 circling interceptors', delta: 'Expands offshore strike objectives across wider bay spacing', objective: 'Sink 3 archipelago fleet targets', bonus: 'Finish with ≥70% hull', gates: 0, targets: 3, enemies: 2, timeLimit: 165, endurance: null, checkpoints: [] },
    { name: 'Archway Precision', activity: 'precision', start: 'Twin Peak Channel', route: '6 tighter ring checkpoints threading past high headland slopes', delta: 'Rewards smooth altitude hold over uneven island terrain', objective: 'Thread all 6 island rings', bonus: 'Finish with ≥85% hull', gates: 6, targets: 0, enemies: 1, timeLimit: 120, endurance: null, checkpoints: [3] },
    { name: 'Monsoon Watch', activity: 'endurance', start: 'Outer Reef Orbit', route: 'Hold airspace for 65 s against 3 patrolling raiders', delta: 'Longer endurance window testing flare timing and energy', objective: 'Survive 65 s & down 2 raiders', bonus: 'Finish with ≥70% hull', gates: 0, targets: 0, enemies: 3, timeLimit: 135, endurance: 65, checkpoints: [] },
    { name: 'Archipelago Gauntlet', activity: 'mixed', start: 'Lagoon Command Line', route: '5 gates directly into a 3-target offshore strike and 2 escorts', delta: 'Full multi-objective island run preparing for Reef Viper', objective: 'Clear 5 gates & 3 naval targets', bonus: 'Clear in under 110 s', gates: 5, targets: 3, enemies: 2, timeLimit: 175, endurance: null, checkpoints: [3] },
    { name: 'Boss: Reef Viper', activity: 'boss', start: 'Outer Lagoon Arena', route: '3-phase duel against S-02 REEF VIPER and 2 island wingmen', delta: 'Faster missile-heavy boss encounter introducing flare defense', objective: 'Defeat S-02 REEF VIPER (3 phases)', bonus: 'Finish with ≥60% hull', gates: 0, targets: 0, enemies: 2, timeLimit: 250, endurance: null, checkpoints: [] },
  ],
  'stage-3': [
    { name: 'Alpine Rollout', activity: 'departure', start: 'Mountain Valley Runway', route: 'High-altitude canyon runway launch climbing between towering walls', delta: 'First mountain departure among tall snow-capped canyon peaks', objective: 'Complete mountain departure & clear 4 gates', bonus: 'Finish with ≥80% hull', gates: 4, targets: 0, enemies: 1, timeLimit: 120, endurance: null, checkpoints: [2] },
    { name: 'Snowline Corridor', activity: 'gates', start: 'Lower Valley Gate', route: '5 broad valley gates winding upward toward snow ridges', delta: 'Introduces steeper climbing angles with wide beginner room', objective: 'Pass through all 5 snowline gates', bonus: 'Clear in under 66 s', gates: 5, targets: 0, enemies: 0, timeLimit: 112, endurance: null, checkpoints: [3] },
    { name: 'Glacier Outpost', activity: 'exploration', start: 'North Ridge Saddle', route: '4 canyon gates scouting 2 mountain radar/fuel sites', delta: 'First high-valley surface strike near terrain slopes', objective: 'Clear 4 gates & strike 2 base sites', bonus: 'Accuracy ≥50%', gates: 4, targets: 2, enemies: 1, timeLimit: 150, endurance: null, checkpoints: [2] },
    { name: 'Thin-Air Sprint', activity: 'timed-route', start: 'High Pass West', route: '6 swift valley checkpoints through shifting mountain light', delta: 'Timed canyon run teaching crisp turn anticipation', objective: 'Clear 6 pass gates before timeout', bonus: 'Keep ≥20 s remaining', gates: 6, targets: 0, enemies: 0, timeLimit: 90, endurance: null, checkpoints: [3] },
    { name: 'Ridge Intercept', activity: 'intercept', start: 'Central Snow Bowl', route: 'Engage 3 high-altitude patrol jets above the valley floor', delta: 'Air combat now unfolds between towering mountain walls', objective: 'Down 3 ridge patrol jets', bonus: 'Finish with ≥75% hull', gates: 0, targets: 0, enemies: 3, timeLimit: 155, endurance: null, checkpoints: [] },
    { name: 'Base Suppression', activity: 'strike', start: 'Alpha Gorge Entry', route: 'Disable 3 base fuel/radar sites defended by 2 patrol jets', delta: 'High-value canyon ground strike demanding dive pull-ups', objective: 'Destroy 3 mountain base sites', bonus: 'Finish with ≥70% hull', gates: 0, targets: 3, enemies: 2, timeLimit: 165, endurance: null, checkpoints: [] },
    { name: 'Needle Pass', activity: 'precision', start: 'Upper Summit Gap', route: '7 tighter rings curving through the upper alpine gorge', delta: 'Adds a 7th precision gate with narrower margin for error', objective: 'Thread all 7 summit rings', bonus: 'Finish with ≥80% hull', gates: 7, targets: 0, enemies: 1, timeLimit: 125, endurance: null, checkpoints: [4] },
    { name: 'Frost Endurance', activity: 'endurance', start: 'Peak Holding Ring', route: 'Hold 70 s in thin mountain air vs 3 persistent jets', delta: 'Tests stall awareness and climb management while evading', objective: 'Survive 70 s & down 2 jets', bonus: 'Finish with ≥70% hull', gates: 0, targets: 0, enemies: 3, timeLimit: 140, endurance: 70, checkpoints: [] },
    { name: 'Summit Approach', activity: 'mixed', start: 'Valley Overlook', route: '6 canyon gates straight into base strikes and 3 interceptors', delta: 'Full mountain strike combining every alpine flight skill', objective: 'Clear 6 gates & 2 base sites', bonus: 'Clear in under 112 s', gates: 6, targets: 2, enemies: 3, timeLimit: 175, endurance: null, checkpoints: [3] },
    { name: 'Boss: Summit Condor', activity: 'boss', start: 'Himalayan Peak Basin', route: '3-phase duel against S-03 SUMMIT CONDOR and wingman pair', delta: 'High-altitude boss featuring steeper dive-and-climb duels', objective: 'Defeat S-03 SUMMIT CONDOR (3 phases)', bonus: 'Finish with ≥60% hull', gates: 0, targets: 0, enemies: 2, timeLimit: 250, endurance: null, checkpoints: [] },
  ],
  'stage-4': [
    { name: 'Deck Launch', activity: 'departure', start: 'Carrier Flight Deck', route: 'Dramatic carrier catapult launch straight over escort destroyers', delta: 'Unique carrier departure starting at Stage 3 Lv 8–9 challenge', objective: 'Complete carrier launch & clear 4 fleet gates', bonus: 'Finish with ≥80% hull', gates: 4, targets: 0, enemies: 2, timeLimit: 125, endurance: null, checkpoints: [2] },
    { name: 'Outer Screen', activity: 'gates', start: 'Port Fleet Flank', route: '5 sweeping maritime gates circling the moving carrier group', delta: 'Adds maneuvering around moving ships and AA flak arcs', objective: 'Fly through all 5 fleet screen gates', bonus: 'Clear in under 65 s', gates: 5, targets: 0, enemies: 1, timeLimit: 110, endurance: null, checkpoints: [3] },
    { name: 'Destroyer Sweep', activity: 'exploration', start: 'Bow Sector North', route: '4 recon gates identifying 3 naval targets across the basin', delta: 'Wider sea-zone recon with active flak resistance', objective: 'Clear 4 gates & sink 3 targets', bonus: 'Accuracy ≥50%', gates: 4, targets: 3, enemies: 2, timeLimit: 155, endurance: null, checkpoints: [2] },
    { name: 'Flak Corridor', activity: 'timed-route', start: 'Stern Wake Line', route: '6 high-speed gates skimming above destroyer wakes', delta: 'Fast timed pass right across defensive naval lanes', objective: 'Clear 6 wake gates before timeout', bonus: 'Keep ≥18 s remaining', gates: 6, targets: 0, enemies: 1, timeLimit: 88, endurance: null, checkpoints: [3] },
    { name: 'CAP Interception', activity: 'intercept', start: 'Fleet Air Umbrella', route: 'Engage 4 carrier-launched patrol fighters over open water', delta: 'Raises dogfight count to 4 simultaneous airborne jets', objective: 'Down 4 fleet CAP fighters', bonus: 'Finish with ≥70% hull', gates: 0, targets: 0, enemies: 4, timeLimit: 165, endurance: null, checkpoints: [] },
    { name: 'Carrier Strike', activity: 'strike', start: 'High Dive Point', route: 'Sink 4 warships & offshore rigs defended by heavy AA', delta: 'Larger armada target list demanding smart ASM pacing', objective: 'Sink 4 naval fleet targets', bonus: 'Finish with ≥65% hull', gates: 0, targets: 4, enemies: 2, timeLimit: 175, endurance: null, checkpoints: [] },
    { name: 'Deck Skim Rings', activity: 'precision', start: 'Starboard Approach', route: '7 precise low-altitude rings across open sea and rigs', delta: 'Tests safe low-level flight above waves without splashing down', objective: 'Thread all 7 low-sea rings', bonus: 'Finish with ≥80% hull', gates: 7, targets: 0, enemies: 1, timeLimit: 122, endurance: null, checkpoints: [4] },
    { name: 'Blue-Water Hold', activity: 'endurance', start: 'Fleet Patrol Box', route: 'Hold airspace for 75 s against 4 active CAP interceptors', delta: 'Longer maritime endurance pushing flare & G-load control', objective: 'Survive 75 s & down 2 fighters', bonus: 'Finish with ≥65% hull', gates: 0, targets: 0, enemies: 4, timeLimit: 145, endurance: 75, checkpoints: [] },
    { name: 'Armada Breach', activity: 'mixed', start: 'Strike Group Edge', route: '5 gates directly into sinking 4 heavy fleet targets', delta: 'Complete carrier battle dress rehearsal before Aegis Titan', objective: 'Clear 5 gates & 4 fleet targets', bonus: 'Clear in under 125 s', gates: 5, targets: 4, enemies: 3, timeLimit: 185, endurance: null, checkpoints: [3] },
    { name: 'Boss: Aegis Titan', activity: 'boss', start: 'Carrier Strike Zone', route: '3-phase naval boss battle vs S-04 AEGIS TITAN & 3 escorts', delta: 'Armada flagship boss combining air escorts with surface flak', objective: 'Defeat S-04 AEGIS TITAN (3 phases)', bonus: 'Finish with ≥55% hull', gates: 0, targets: 2, enemies: 3, timeLimit: 265, endurance: null, checkpoints: [] },
  ],
  'stage-5': [
    { name: 'Storm Break', activity: 'departure', start: 'Highland Storm Strip', route: 'Launch straight into moody amber clouds with mild crosswind drift', delta: 'Introduces gentle storm crosswinds at Stage 4 Lv 8–9 challenge', objective: 'Complete storm climb & clear 4 gates', bonus: 'Finish with ≥75% hull', gates: 4, targets: 0, enemies: 2, timeLimit: 125, endurance: null, checkpoints: [2] },
    { name: 'Crosswind Run', activity: 'gates', start: 'Squall Valley West', route: '6 highland gates with readable wind drift across narrow ridges', delta: 'First gate course where light lateral drift rewards steady trim', objective: 'Clear all 6 crosswind gates', bonus: 'Clear in under 72 s', gates: 6, targets: 0, enemies: 1, timeLimit: 115, endurance: null, checkpoints: [3] },
    { name: 'Squall Outpost', activity: 'exploration', start: 'Cloud Deck North', route: '5 visibility-assisted gates locating 2 highland targets', delta: 'Dense haze makes radar and lock-diamond reading essential', objective: 'Clear 5 gates & strike 2 sites', bonus: 'Accuracy ≥50%', gates: 5, targets: 2, enemies: 2, timeLimit: 155, endurance: null, checkpoints: [3] },
    { name: 'Gale Dash', activity: 'timed-route', start: 'Thunder Saddle', route: '7 brisk timed gates racing the highland front', delta: 'Tightens timed highland checkpoints under steady wind gusts', objective: 'Clear 7 gale gates before timeout', bonus: 'Keep ≥16 s remaining', gates: 7, targets: 0, enemies: 1, timeLimit: 92, endurance: null, checkpoints: [4] },
    { name: 'Shadow Pack', activity: 'intercept', start: 'Highland Basin', route: 'Engage 4 storm-camouflaged jets weaving through amber cloud', delta: 'Aggressive intercept cadence demanding radar tracking', objective: 'Down 4 storm patrol fighters', bonus: 'Finish with ≥65% hull', gates: 0, targets: 0, enemies: 4, timeLimit: 170, endurance: null, checkpoints: [] },
    { name: 'Relay Strike', activity: 'strike', start: 'Storm Ridge East', route: 'Knock out 3 highland installations defended by 3 fighters', delta: 'Combines windy dive passes with faster airborne resistance', objective: 'Destroy 3 storm relay targets', bonus: 'Finish with ≥65% hull', gates: 0, targets: 3, enemies: 3, timeLimit: 180, endurance: null, checkpoints: [] },
    { name: 'Eye of the Gale', activity: 'precision', start: 'Upper Cloud Gap', route: '8 narrow precision rings curving cleanly around the canyon', delta: 'Adds an 8th ring pushing smooth high-speed precision', objective: 'Thread all 8 gale rings', bonus: 'Finish with ≥75% hull', gates: 8, targets: 0, enemies: 2, timeLimit: 132, endurance: null, checkpoints: [4] },
    { name: 'Whiteout Hold', activity: 'endurance', start: 'Squall Holding Box', route: 'Survive 80 s under steady wind gusts against 4 fighters', delta: 'Peak endurance trial uniting flares, crosswinds & energy control', objective: 'Survive 80 s & down 3 fighters', bonus: 'Finish with ≥65% hull', gates: 0, targets: 0, enemies: 4, timeLimit: 155, endurance: 80, checkpoints: [] },
    { name: 'Tempest Gauntlet', activity: 'mixed', start: 'Highland Front', route: '6 windy gates transitioning into 3 sites and 3 interceptors', delta: 'Combined storm assault testing every learned mechanic', objective: 'Clear 6 gates & 3 targets', bonus: 'Clear in under 125 s', gates: 6, targets: 3, enemies: 3, timeLimit: 190, endurance: null, checkpoints: [3] },
    { name: 'Boss: Tempest Spectre', activity: 'boss', start: 'Storm Peak Arena', route: '3-phase duel vs S-05 TEMPEST SPECTRE amid highland gusts', delta: 'High-intensity storm boss with rapid volley phase shifts', objective: 'Defeat S-05 TEMPEST SPECTRE (3 phases)', bonus: 'Finish with ≥55% hull', gates: 0, targets: 0, enemies: 3, timeLimit: 270, endurance: null, checkpoints: [] },
  ],
  'stage-6': [
    { name: 'Frontier Ignition', activity: 'departure', start: 'Apex Advanced Airfield', route: 'Futuristic runway departure climbing into crimson-gold twilight skies', delta: 'Final stage departure starting near Stage 5 Lv 8–9 intensity', objective: 'Complete frontier launch & clear 5 gates', bonus: 'Finish with ≥75% hull', gates: 5, targets: 0, enemies: 2, timeLimit: 128, endurance: null, checkpoints: [3] },
    { name: 'Vector Trial', activity: 'gates', start: 'Frontier Gate One', route: '7 high-speed gates linking canyon turns and sharp climbouts', delta: 'Rapid direction shifts rewarding full throttle discipline', objective: 'Clear all 7 vector gates', bonus: 'Clear in under 74 s', gates: 7, targets: 0, enemies: 2, timeLimit: 118, endurance: null, checkpoints: [4] },
    { name: 'Perimeter Sweep', activity: 'exploration', start: 'Outer Frontier Rim', route: '6 gates sweeping 3 fortified frontier base sites', delta: 'Blends high-tempo canyon navigation with multi-site strikes', objective: 'Clear 6 gates & strike 3 sites', bonus: 'Accuracy ≥55%', gates: 6, targets: 3, enemies: 2, timeLimit: 165, endurance: null, checkpoints: [3] },
    { name: 'Mach Corridor', activity: 'timed-route', start: 'Twilight Gorge', route: '8 thrilling canyon checkpoints engineered for afterburner rhythm', delta: 'Fastest timed course in the entire 60-level Career', objective: 'Clear 8 Mach gates before timeout', bonus: 'Keep ≥15 s remaining', gates: 8, targets: 0, enemies: 2, timeLimit: 96, endurance: null, checkpoints: [4] },
    { name: 'Apex Guard', activity: 'intercept', start: 'Frontier Airspace', route: 'Outfly 5 elite frontier interceptors across high canyon walls', delta: 'Largest pure dogfight squadron in Career Mode (5 jets)', objective: 'Down 5 frontier interceptors', bonus: 'Finish with ≥65% hull', gates: 0, targets: 0, enemies: 5, timeLimit: 185, endurance: null, checkpoints: [] },
    { name: 'Citadel Strike', activity: 'strike', start: 'High Approach Vector', route: 'Destroy 4 fortified frontier targets guarded by 4 patrol jets', delta: 'Highest ground-strike pressure with smart checkpoint balance', objective: 'Destroy 4 frontier installations', bonus: 'Finish with ≥60% hull', gates: 0, targets: 4, enemies: 4, timeLimit: 195, endurance: null, checkpoints: [] },
    { name: 'Horizon Rings', activity: 'precision', start: 'Crown Ridge', route: '8 tight precision rings threading high peaks at twilight', delta: 'Final precision mastery exam with minimal slip allowance', objective: 'Thread all 8 horizon rings', bonus: 'Finish with ≥75% hull', gates: 8, targets: 0, enemies: 2, timeLimit: 130, endurance: null, checkpoints: [4] },
    { name: 'Frontier Siege', activity: 'endurance', start: 'Central Frontier Bowl', route: 'Survive 85 s of sustained combat vs 5 elite wingmen', delta: 'Ultimate endurance test before the two finale sorties', objective: 'Survive 85 s & down 3 fighters', bonus: 'Finish with ≥60% hull', gates: 0, targets: 0, enemies: 5, timeLimit: 165, endurance: 85, checkpoints: [] },
    { name: 'Gate to Sovereign', activity: 'mixed', start: 'Command Corridor', route: '7 gates feeding straight into 3 fortified targets and 4 jets', delta: 'Grand synthesis run uniting every skill from Stages 1–6', objective: 'Clear 7 gates & 3 targets', bonus: 'Clear in under 130 s', gates: 7, targets: 3, enemies: 4, timeLimit: 195, endurance: null, checkpoints: [4] },
    { name: 'Finale: Apex Sovereign', activity: 'boss', start: 'Apex Frontier Citadel', route: '4-phase grand finale vs S-06 APEX SOVEREIGN & elite escorts', delta: 'Final 4-phase boss unlocking the Career Complete screen', objective: 'Defeat S-06 APEX SOVEREIGN (4 phases)', bonus: 'Finish with ≥55% hull', gates: 0, targets: 2, enemies: 3, timeLimit: 300, endurance: null, checkpoints: [] },
  ],
};

function computeDifficultyIndex(stageIdx: number, indexInStage: number): number {
  // Stage N+1 Level 1 starts near Stage N Level 8-9 difficulty, ramping cleanly to Level 10 Boss.
  const baseByStage = [1.0, 2.35, 3.7, 5.05, 6.4, 7.75] as const;
  const stageBase = baseByStage[stageIdx] ?? 1.0;
  const step = indexInStage === 10 ? 2.15 : (indexInStage - 1) * 0.21;
  return Number((stageBase + step).toFixed(2));
}

function buildAllLevels(): readonly CareerLevelSpec[] {
  const levels: CareerLevelSpec[] = [];
  for (let sIdx = 0; sIdx < CAREER_STAGES.length; sIdx++) {
    const stage = CAREER_STAGES[sIdx]!;
    const bps = STAGE_BLUEPRINTS[stage.id] ?? [];
    for (let i = 0; i < LEVELS_PER_STAGE; i++) {
      const bp = bps[i]!;
      const levelNumber = sIdx * LEVELS_PER_STAGE + i + 1;
      const indexInStage = i + 1;
      const id = `c-${String(levelNumber).padStart(2, '0')}`;
      const diffIndex = computeDifficultyIndex(sIdx, indexInStage);
      const isBoss = indexInStage === 10;
      const isDeparture = indexInStage === 1;
      const isOcean = stage.sortie === 'ocean-strike';
      const spawnY = isDeparture ? (isOcean ? 112 : 122) : (isOcean ? 265 : 310);
      const spawnZ = isDeparture ? (isOcean ? 690 : 760) : (isOcean ? 540 : 620);
      const windStrength = stage.number === 5 ? 0.55 + i * 0.045 : stage.number === 6 && i >= 6 ? 0.25 : stage.number === 2 ? 0.14 : 0;
      const gateRadius = bp.activity === 'precision'
        ? Math.max(36, 46 - sIdx * 1.4)
        : Math.max(40, 56 - sIdx * 1.8 - (i * 0.5));

      levels.push({
        id,
        levelNumber,
        indexInStage,
        stageId: stage.id,
        stageNumber: stage.number,
        name: bp.name,
        activity: bp.activity,
        objectiveText: bp.objective,
        startLocationLabel: bp.start,
        spawnPos: [0, spawnY, spawnZ],
        routeSummary: bp.route,
        uniqueDelta: bp.delta,
        difficulty: {
          index: diffIndex,
          enemyCount: bp.enemies,
          enemyHpScale: Number((0.88 + sIdx * 0.14 + i * 0.03).toFixed(2)),
          enemyFireCooldownSec: Number(Math.max(3.4, 7.6 - sIdx * 0.55 - i * 0.18).toFixed(2)),
          gateCount: bp.gates,
          gateRadiusMeters: Math.round(gateRadius),
          targetCount: bp.targets,
          timeLimitSec: bp.timeLimit,
          enduranceSec: bp.endurance,
          windStrength: Number(windStrength.toFixed(2)),
          checkpointGates: bp.checkpoints,
        },
        bonusGoalText: bp.bonus,
        completionCondition: bp.objective,
        failureCondition: bp.timeLimit
          ? 'Aircraft lost/crashed or objective timer expires'
          : 'Aircraft lost or shot down',
        hasCheckpoints: bp.checkpoints.length > 0,
        firstTimeRewardCredits: isBoss ? 650 + sIdx * 150 : 120 + sIdx * 35 + i * 18,
        departureKind: isDeparture ? stage.departureKind : null,
        boss: isBoss ? STAGE_BOSSES[stage.id] : null,
      });
    }
  }
  return levels;
}

export const CAREER_LEVELS: readonly CareerLevelSpec[] = buildAllLevels();

export function getCareerStage(stageId: StageId): CareerStageSpec {
  return CAREER_STAGES.find((s) => s.id === stageId) ?? CAREER_STAGES[0]!;
}

export function getCareerLevel(levelId: string): CareerLevelSpec {
  return CAREER_LEVELS.find((l) => l.id === levelId) ?? CAREER_LEVELS[0]!;
}

export function getCareerLevelByNumber(levelNumber: number): CareerLevelSpec {
  const clamped = Math.max(1, Math.min(CAREER_TOTAL_LEVELS, Math.floor(levelNumber)));
  return CAREER_LEVELS[clamped - 1] ?? CAREER_LEVELS[0]!;
}

export function getStageLevels(stageId: StageId): readonly CareerLevelSpec[] {
  return CAREER_LEVELS.filter((l) => l.stageId === stageId);
}

export function computePilotRank(totalStars: number, careerCompleted = false): PilotRankSpec {
  if (careerCompleted) return PILOT_RANKS[PILOT_RANKS.length - 1]!;
  let best = PILOT_RANKS[0]!;
  for (const r of PILOT_RANKS) {
    if (totalStars >= r.minStars) best = r;
  }
  return best;
}
