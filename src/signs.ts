// signs.ts — what the Neon City signs say. Night-market Tokyo / cyberpunk, no brands.
// Any character used here must be in the sign font subset: run `python3 scripts/build_sign_font.py`.

/** Horizontal signs on walls and rooftops. */
export const SIGN_WORDS = [
  "HOTEL", "RAMEN", "KARAOKE", "IZAKAYA", "SUSHI BAR", "OPEN 24H", "PACHINKO", "NOODLES",
  "CAPSULE INN", "ARCADE", "CYBER CAFE", "LOVE HOTEL", "NIGHT CLUB", "PHARMACY", "VR LOUNGE",
  "IMPLANTS", "NO VACANCY", "LIVE MUSIC", "DUMPLINGS", "TATTOO",
  "ラーメン", "ホテル", "カラオケ", "居酒屋", "寿司", "営業中", "薬局", "電脳", "酒場", "ゲーム", "夜市", "未来",
];

/** Vertical blade signs: read top to bottom, one character per cell. */
export const BLADE_WORDS = ["ラーメン", "カラオケ", "居酒屋", "寿司", "営業中", "電脳街", "酒場", "ホテル", "焼肉", "餃子", "喫茶", "占い", "宿", "薬"];

export const SIGN_FONT = '"PR Signs"';
