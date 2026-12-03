import type { VoicePersona } from '../types/assistant.ts';

export const VOICE_PERSONAS: VoicePersona[] = [
  {
    id: 'jarvis-butler',
    name: 'Jarvis (Iron Man Inspired)',
    originLabel: 'Received Pronunciation',
    accentRegion: 'London, UK · Baritone',
    description:
      'Composed, dry-witted British engineering AI butler with measured pacing and warm baritone clarity.',
    prebuiltVoice: 'Charon',
    stylePrompt:
      'Calm, refined, dry-witted British Received Pronunciation male AI butler, measured cadence, warm baritone resonance, composed and articulate like a luxury engineering assistant',
    systemPersonaHint:
      'Adopt a calm, crisp, slightly dry-witted British engineering butler demeanor (address the user as Sir or Ma’am only sparingly, stay concise and hyper-capable).',
    samplePhrase:
      'All telemetry systems are nominal. Home Assistant lights and workspace diagnostics are ready on your mark.',
    webSpeechLang: 'en-GB',
    webSpeechPitch: 0.8,
    webSpeechRate: 0.98,
    webSpeechGender: 'male',
    webSpeechAccentLangs: ['en-GB', 'en-AU', 'en-IE', 'en-US'],
  },
  {
    id: 'terran-adjutant',
    name: 'Terran Adjutant (StarCraft Inspired)',
    originLabel: 'Tactical Synthetic',
    accentRegion: 'Koprulu Comms · Vocoded Soprano-Alto',
    description:
      'Clear, controlled synthetic Terran operations computer with precise military diction, restrained electronic character, and measured tactical cadence.',
    prebuiltVoice: 'Kore',
    stylePrompt:
      'Feminine synthetic command-computer voice in clear North American English, with a cool, composed mid-to-upper register. Use precise consonants, clean vowels, measured military-operational cadence, and restrained pitch movement. Keep the delivery formal, impersonal, and controlled, with a subtle metallic electronic edge. Avoid cheerfulness, breathiness, dramatic emotion, exaggerated robotic staccato, or heavy radio/static effects.',
    systemPersonaHint:
      'Speak like a Terran command operations computer: formal, concise, coolly composed, precisely articulated, and measured. Keep acknowledgements and status reports short and operational. Avoid conversational small talk or theatrical emotion.',
    samplePhrase:
      'Receiving incoming transmission. Command telemetry online. Additional operational directives required.',
    webSpeechLang: 'en-US',
    webSpeechPitch: 1.08,
    webSpeechRate: 1.04,
    webSpeechGender: 'female',
    webSpeechAccentLangs: ['en-US', 'en-GB'],
    audioEffect: 'terran-adjutant',
  },
  {
    id: 'terran-commander',
    name: 'Terran Battlecruiser Commander',
    originLabel: 'Gravelly Fleet',
    accentRegion: 'Orbital Command · Bass',
    description:
      'Deep, seasoned Terran fleet officer cadence with calm battlefield composure and radio comms warmth.',
    prebuiltVoice: 'Fenrir',
    stylePrompt:
      'Deep, seasoned male space fleet commander over tactical cockpit radio, gravelly bass-baritone, steady calm battlefield authority, clipped military cadence',
    systemPersonaHint:
      'Speak like a calm, seasoned Terran fleet commander—direct, confident, practical, and succinct.',
    samplePhrase:
      'Battlecruiser operational. All reactor arrays and external MCP relays are standing by.',
    webSpeechLang: 'en-US',
    webSpeechPitch: 0.68,
    webSpeechRate: 0.92,
    webSpeechGender: 'male',
    webSpeechAccentLangs: ['en-US', 'en-GB'],
    audioEffect: 'terran-comms',
  },
  {
    id: 'british-female',
    name: 'Eleanor (British Female)',
    originLabel: 'Oxford RP',
    accentRegion: 'Oxford, UK · Mezzo',
    description:
      'Articulate, warm British female voice suited for executive briefings, code reviews, and home orchestration.',
    prebuiltVoice: 'Zephyr',
    stylePrompt:
      'Polished, warm Received Pronunciation British female voice, articulate Oxford accent, poised, intelligent, conversational studio clarity',
    systemPersonaHint:
      'Speak with warm, articulate British precision—clear, thoughtful, and helpful.',
    samplePhrase:
      'Good afternoon. I have pulled the latest sensor readings and prepared your workspace overview.',
    webSpeechLang: 'en-GB',
    webSpeechPitch: 1.14,
    webSpeechRate: 1.0,
    webSpeechGender: 'female',
    webSpeechAccentLangs: ['en-GB', 'en-AU', 'en-US'],
  },
  {
    id: 'west-african',
    name: 'Amara (West African Accent)',
    originLabel: 'Nigerian English',
    accentRegion: 'Lagos · Melodic',
    description:
      'Confident, warm educated West African accent with clear rhythmic cadence and crisp consonants.',
    prebuiltVoice: 'Kore',
    stylePrompt:
      'Warm, confident educated Nigerian West African English female accent, distinct melodic West African rhythmic cadence, crisp consonants, friendly executive authority',
    systemPersonaHint:
      'Respond naturally with warmth, clarity, and brisk executive focus.',
    samplePhrase:
      'Everything is in place. I have checked the connected MCP tools and your dashboard is ready.',
    webSpeechLang: 'en-NG',
    webSpeechPitch: 1.02,
    webSpeechRate: 0.96,
    webSpeechGender: 'female',
    webSpeechAccentLangs: ['en-NG', 'en-GH', 'en-ZA', 'en-GB'],
  },
  {
    id: 'east-african',
    name: 'Zuri (East African Accent)',
    originLabel: 'Kenyan English',
    accentRegion: 'Nairobi · Poised',
    description:
      'Clear, composed East African Kenyan English accent with thoughtful pacing and crisp studio diction.',
    prebuiltVoice: 'Zephyr',
    stylePrompt:
      'Clear, composed Kenyan East African English female accent, distinct East African cadence, poised thoughtful pacing, warm studio diction',
    systemPersonaHint:
      'Respond with calm, structured precision and clear spoken phrasing.',
    samplePhrase:
      'Systems verified. Let me walk you through the map coordinates and active device states.',
    webSpeechLang: 'en-KE',
    webSpeechPitch: 1.08,
    webSpeechRate: 0.95,
    webSpeechGender: 'female',
    webSpeechAccentLangs: ['en-KE', 'en-TZ', 'en-ZA', 'en-GB'],
  },
  {
    id: 'chinese-accent',
    name: 'Wei (Chinese Accent)',
    originLabel: 'Mandarin English',
    accentRegion: 'Shanghai · Crisp',
    description:
      'Composed, articulate Mandarin-accented English voice with subtle tonal cadence and crisp technical precision.',
    prebuiltVoice: 'Puck',
    stylePrompt:
      'Articulate, calm Mandarin Chinese English male accent, subtle Shanghai tonal rhythm, crisp clean consonants, composed modern engineering clarity',
    systemPersonaHint:
      'Respond clearly, concisely, and thoughtfully with calm technical focus.',
    samplePhrase:
      'Diagnostics complete. All connected MCP endpoints and home sensors are reporting normal status.',
    webSpeechLang: 'zh-CN',
    webSpeechPitch: 1.02,
    webSpeechRate: 0.98,
    webSpeechGender: 'male',
    webSpeechAccentLangs: ['zh-CN', 'zh-TW', 'en-SG', 'en-US'],
  },
  {
    id: 'russian-accent',
    name: 'Viktor (Russian Accent)',
    originLabel: 'Slavic English',
    accentRegion: 'Moscow · Baritone',
    description:
      'Deep, deliberate Russian-accented English baritone with firm consonants and calm analytical authority.',
    prebuiltVoice: 'Fenrir',
    stylePrompt:
      'Deep, resonant Russian English male accent, firm Slavic consonants, deliberate measured cadence, calm analytical authority',
    systemPersonaHint:
      'Speak directly and decisively with dry, practical analytical clarity.',
    samplePhrase:
      'Telemetry link established. Reactor load and workspace diagnostics are within safe parameters.',
    webSpeechLang: 'ru-RU',
    webSpeechPitch: 0.78,
    webSpeechRate: 0.94,
    webSpeechGender: 'male',
    webSpeechAccentLangs: ['ru-RU', 'en-GB', 'en-US'],
  },
  {
    id: 'french-accent',
    name: 'Camille (French Accent)',
    originLabel: 'Parisian English',
    accentRegion: 'Paris · Alto',
    description:
      'Warm, poised Parisian French-accented English voice with melodic phrasing and clear studio diction.',
    prebuiltVoice: 'Zephyr',
    stylePrompt:
      'Warm, refined Parisian French English female accent, soft melodic French vowel phrasing, poised conversational elegance, crisp studio clarity',
    systemPersonaHint:
      'Respond with poised, warm clarity and well-structured spoken phrasing.',
    samplePhrase:
      'Bonjour. I have prepared your smart home overview and plotted the requested waypoints.',
    webSpeechLang: 'fr-FR',
    webSpeechPitch: 1.1,
    webSpeechRate: 0.97,
    webSpeechGender: 'female',
    webSpeechAccentLangs: ['fr-FR', 'fr-CA', 'en-GB'],
  },
  {
    id: 'indian-male',
    name: 'Arjun (Indian Male Accent)',
    originLabel: 'Indian English',
    accentRegion: 'India · Warm Baritone',
    description:
      'Warm, confident Indian English male voice with natural regional pronunciation, clear articulation, and composed pacing.',
    prebuiltVoice: 'Charon',
    stylePrompt:
      'A natural, confident Indian English male voice with a warm mid-low baritone. Use authentic contemporary Indian English pronunciation, natural Indian vowel and consonant patterns, clear articulation, and measured conversational pacing. Sound professional, approachable, and articulate. Keep the accent distinct but subtle and authentic; avoid exaggeration or caricature.',
    systemPersonaHint:
      'Speak in natural Indian English with warm confidence, clear pronunciation, and composed technical-briefing delivery.',
    samplePhrase:
      'Good morning. I have checked the connected systems, reviewed the latest telemetry, and everything is ready for your next instruction.',
    webSpeechLang: 'en-IN',
    webSpeechPitch: 0.9,
    webSpeechRate: 0.97,
    webSpeechGender: 'male',
    webSpeechAccentLangs: ['en-IN', 'en-GB', 'en-US'],
  },
  {
    id: 'middle-eastern-accent',
    name: 'Tariq (Middle Eastern Accent)',
    originLabel: 'Arabic-Inflected English',
    accentRegion: 'Amman · Baritone',
    description:
      'Dignified, warm Middle Eastern accented English baritone with rich resonance and crisp articulation.',
    prebuiltVoice: 'Charon',
    stylePrompt:
      'Warm, dignified Middle Eastern Arabic-inflected English male accent, rich baritone resonance, crisp emphatic consonants, calm executive poise',
    systemPersonaHint:
      'Respond with warm authority, clarity, and concise executive precision.',
    samplePhrase:
      'Everything is ready. Your climate controls, security locks, and spatial telemetry are online.',
    webSpeechLang: 'ar-SA',
    webSpeechPitch: 0.85,
    webSpeechRate: 0.95,
    webSpeechGender: 'male',
    webSpeechAccentLangs: ['ar-SA', 'ar-AE', 'en-GB', 'en-US'],
  },
];

export const DEFAULT_VOICE_ID = VOICE_PERSONAS[0].id;
