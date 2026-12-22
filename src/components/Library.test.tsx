import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Library } from './Library';
import { makeScore } from '../test/fixtures';

describe('Library', () => {
  it('shows an inviting empty state when there are no saved scores', () => {
    render(<Library scores={[]} currentId={null} onOpen={() => {}} onDelete={() => {}} />);
    expect(screen.getByText('你的第一份乐谱，还在等一段旋律')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /去上传音频/ })).toHaveAttribute('href', '#studio');
  });

  it('renders saved scores, filters by title, and reports clicks', () => {
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    const scores = [
      makeScore({ id: 'a', title: '小星星', author: '民谣' }),
      makeScore({ id: 'b', title: 'Flower Dance', author: 'DJ OKAWARI' }),
    ];
    render(<Library scores={scores} currentId="a" onOpen={onOpen} onDelete={onDelete} />);

    expect(screen.getByText('小星星')).toBeInTheDocument();
    expect(screen.getByText('Flower Dance')).toBeInTheDocument();
    expect(screen.getByText(/已保存/)).toHaveTextContent('2');

    const search = screen.getByPlaceholderText('搜索曲名或作者');
    fireEvent.change(search, { target: { value: 'flower' } });
    expect(screen.queryByText('小星星')).not.toBeInTheDocument();
    expect(screen.getByText('Flower Dance')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: '不存在的歌' } });
    expect(screen.getByText(/没有找到和/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(screen.getByText('小星星')).toBeInTheDocument();

    const card = screen.getByText('小星星').closest('article');
    expect(card).not.toBeNull();
    const buttons = within(card as HTMLElement).getAllByRole('button');
    fireEvent.click(buttons[0]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe('a');
    fireEvent.click(buttons[1]);
    expect(onDelete).toHaveBeenCalledWith('a');
  });
});
