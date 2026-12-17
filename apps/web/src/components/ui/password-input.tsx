'use client';

import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input, type InputProps } from './input';

type PasswordInputProps = Omit<InputProps, 'type'> & { fieldName?: string };

export function PasswordInput({ fieldName = 'password', ...props }: Readonly<PasswordInputProps>) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  const action = `${visible ? 'Hide' : 'Show'} ${fieldName}`;

  return (
    <div className="relative">
      <Input {...props} type={visible ? 'text' : 'password'} className="h-11 pr-12 [&::-ms-reveal]:hidden" />
      <button
        type="button"
        aria-label={action}
        title={action}
        disabled={props.disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible(!visible)}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-md text-foreground-muted hover:text-primary-text disabled:cursor-not-allowed"
      >
        <Icon size={19} aria-hidden="true" />
      </button>
    </div>
  );
}
