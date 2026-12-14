import { type ComponentProps, useLayoutEffect, useRef } from 'react';

const supportsFieldSizing = () =>
  'fieldSizing' in document.documentElement.style;

/**
 * Многоредово поле, което расте с текста (и с шрифта на телефона), за да се вижда целият; екранът или листът се
 * превърта, ако не стига. Расте със `field-sizing`, а в браузър без него височината се мери при всяка промяна.
 */
export function GrowingTextarea({
  className,
  ...props
}: ComponentProps<'textarea'>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: височината следва текста.
  useLayoutEffect(() => {
    const field = ref.current;
    const parent = field?.parentElement;
    if (!field || !parent || supportsFieldSizing()) {
      return;
    }
    // Докато полето е свито за мерене, родителят държи мястото му: иначе страницата се скъсява и превъртането скача.
    parent.style.minHeight = `${parent.offsetHeight}px`;
    field.style.height = 'auto';
    const border = field.offsetHeight - field.clientHeight;
    field.style.height = `${field.scrollHeight + border}px`;
    parent.style.minHeight = '';
  }, [props.value]);

  return (
    <textarea
      {...props}
      ref={ref}
      className={`field__input field__input--growing${className ? ` ${className}` : ''}`}
    />
  );
}
