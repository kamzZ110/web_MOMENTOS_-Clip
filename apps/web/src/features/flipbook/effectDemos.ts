import type { BoothMode } from '@momentos/shared';

export type EffectDemoId =
  | 'kiss-relay' | 'comic-boom'
  | 'magic-wipe' | 'power-up-duo' | 'nope-shake' | 'color-trail-wave'
  | 'smile-bloom' | 'finger-heart' | 'high-five-link';

export interface EffectDemo {
  id: EffectDemoId;
  mode: BoothMode;
  name: string;
  color: string;
  result: string;
  gestures: readonly [string] | readonly [string, string];
  sequential?: boolean;
}

export const EFFECT_DEMOS: readonly EffectDemo[] = [
  { id: 'comic-boom', mode: 'solo', name: 'Comic Boom', color: '#ffcc65',
    gestures: ['Buka mulut seperti kaget'], result: 'Ledakan BOOM! muncul seperti panel komik.' },
  { id: 'nope-shake', mode: 'solo', name: 'Nope Shake', color: '#ffab91',
    gestures: ['Gelengkan kepala ke kiri lalu ke kanan'], result: 'Tulisan NOPE! muncul dengan garis gerak seperti meme.' },
  { id: 'kiss-relay', mode: 'duo', name: 'Kiss Relay', color: '#ed91ad', sequential: true,
    gestures: ['Tiup kiss ke arah tengah', 'Buka telapak tangan untuk menangkap'],
    result: 'Hati terbang ke pasangan lalu pecah menjadi hati kecil.' },
  { id: 'magic-wipe', mode: 'duo', name: 'Magic Wipe', color: '#9d96e6', sequential: true,
    gestures: ['Dekatkan telapak hingga menutup kamera', 'Sibakkan telapak ke samping'],
    result: 'Sapuan sulap membuka adegan baru dengan topi dan bintang.' },
  { id: 'power-up-duo', mode: 'duo', name: 'Power-Up Duo', color: '#b9de77',
    gestures: ['Angkat jempol', 'Angkat jempol'], result: 'Aura dua pemain menyala dan bergabung di tengah.' },
  { id: 'color-trail-wave', mode: 'duo', name: 'Color Trail Wave', color: '#85c6ef',
    gestures: ['Lambaikan tangan ke tengah', 'Lambaikan tangan ke tengah'],
    result: 'Dua jejak warna bertemu dan pecah seperti kembang api.' },
  { id: 'smile-bloom', mode: 'solo', name: 'Smile Bloom', color: '#f39cb0',
    gestures: ['Senyum ke kamera'], result: 'Bunga mekar dari sisi pipi.' },
  { id: 'finger-heart', mode: 'solo', name: 'Finger Heart', color: '#ee6588',
    gestures: ['Silangkan ibu jari dan telunjuk dekat pipi'], result: 'Hati kecil melayang dari ujung jari.' },
  { id: 'high-five-link', mode: 'duo', name: 'High-Five Link', color: '#84c0e8',
    gestures: ['Angkat telapak ke tengah', 'Angkat telapak ke tengah'], result: 'Dua cincin bertemu di antara kamera.' },
];
