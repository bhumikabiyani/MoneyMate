import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { brand } from '../../theme/tokens';

/** The logo mark on a tile: full colour on deep teal, or white on the notification accent. Decorative. */
export function BrandMark({ size, notification = false }: { size: number; notification?: boolean }) {
  const [left, right, coin] = notification ? ['#FFFFFF', '#FFFFFF', '#FFFFFF'] : [brand.ivory, brand.aqua, brand.gold];
  const mark = size * (notification ? 0.6 : 0.64);
  return <View accessible={false} style={{
    width: size, height: size, borderRadius: notification ? size / 2 : size * 0.3,
    backgroundColor: notification ? brand.notification : brand.teal, alignItems: 'center', justifyContent: 'center',
  }}>
    <Svg width={mark} height={mark} viewBox="8 10 84 90">
      <Path d="M22 88V48L50 74" fill="none" stroke={left} strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M50 74L78 48V88" fill="none" stroke={right} strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={22} cy={26} r={10} fill={left} />
      <Circle cx={78} cy={26} r={10} fill={right} />
      <Circle cx={50} cy={74} r={7} fill={coin} />
    </Svg>
  </View>;
}
