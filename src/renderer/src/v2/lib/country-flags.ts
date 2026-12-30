import flagCollection from '@iconify-json/flag/icons.json' with { type: 'json' };
import type { IconifyIcon } from '@iconify/react/offline';

type CountryName<Key extends string> = Key extends `${infer Country}-1x1` ? Country : never;
type CountryCode = CountryName<keyof typeof flagCollection.icons>;

export const countryFlags = Object.fromEntries(
  Object.entries(flagCollection.icons)
    .filter(([name]) => name.endsWith('-1x1'))
    .map(([name, icon]) => [
      name.slice(0, -4),
      { width: flagCollection.width, height: flagCollection.height, ...icon }
    ])
) as Record<CountryCode, IconifyIcon>;
