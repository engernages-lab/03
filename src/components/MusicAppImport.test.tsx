import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MusicAppImport } from './MusicAppImport';

describe('MusicAppImport', () => {
  it('offers a local file chooser and explains the app-import boundary', () => {
    const onChooseFile = vi.fn();
    render(<MusicAppImport onChooseFile={onChooseFile} />);

    expect(screen.getByText('从音乐 App 导入')).toBeInTheDocument();
    expect(screen.getByText(/暂不支持登录音乐 App 账号/)).toBeInTheDocument();
    expect(screen.getByText(/QQ音乐音频怎么导入/)).toBeInTheDocument();
    expect(screen.getByText(/网易云音乐音频怎么导入/)).toBeInTheDocument();
    expect(screen.getByText(/\.ncm 是加密缓存/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /选择本地音乐/ }));
    expect(onChooseFile).toHaveBeenCalledTimes(1);
  });
});
