// La letra del teléfono con tope (2026-12-01). Metro manda aquí cada `import … from 'react-native'` de la app (ver
// metro.config.js): todo sale igual, salvo Text y TextInput, que crecen como mucho 1,3 veces con la letra grande del
// teléfono. Así se lee mejor sin desarmar las pantallas. Una pantalla puede pedir otro tope con maxFontSizeMultiplier.
import { Text as RNText, TextInput as RNTextInput, type TextInputProps, type TextProps } from 'react-native';

export * from 'react-native';

export const FONT_SCALE_CAP = 1.3;

export function Text(props: TextProps) {
  return <RNText maxFontSizeMultiplier={FONT_SCALE_CAP} {...props} />;
}

function TextInputCapped(props: TextInputProps) {
  return <RNTextInput maxFontSizeMultiplier={FONT_SCALE_CAP} {...props} />;
}
// TextInput trae datos propios (TextInput.State): se conservan.
export const TextInput = Object.assign(TextInputCapped, RNTextInput) as unknown as typeof RNTextInput;
