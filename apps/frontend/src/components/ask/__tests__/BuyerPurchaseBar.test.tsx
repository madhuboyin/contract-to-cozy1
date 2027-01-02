import { fireEvent, render, screen } from '@testing-library/react';
import { api } from '@/lib/api/client';
import { BuyerPurchaseBar } from '../BuyerPurchaseBar';

jest.mock('@/lib/api/client', () => ({ api: { getBuyerClosingHome: jest.fn(), getBuyerPlanOverview: jest.fn().mockResolvedValue({ success: true, data: { property: { id: 'p1' }, plan: { status: 'PAUSED' }, accessRole: 'VIEWER' } }) } }));
const response = (stage: string, status = 'ACTIVE') => ({ success: true, data: {
  presentationMode: 'BUYER_CLOSING', overview: { property: { id: 'p1', address: 'Test Street' },
    journey: { stage, status, targetCloseDate: '2027-03-01T00:00:00Z', progress: { percent: 55 } } },
} });

test.each([
  ['OFFER_CONTRACT', 'Contract dates', 'BUYER_CONTRACT_TIMELINE'],
  ['DUE_DILIGENCE', 'Inspection', 'BUYER_INSPECTION_REVIEW'],
  ['CLOSING_PREP', 'Walkthrough', 'BUYER_WALKTHROUGH_READINESS'],
])('purchase shortcuts reflect %s and cannot persist across properties', async (stage, label, operation) => {
  (api.getBuyerClosingHome as jest.Mock).mockResolvedValueOnce(response(stage)).mockResolvedValueOnce(response(stage));
  const onAsk = jest.fn();
  const bar = (id: string) => <BuyerPurchaseBar propertyId={id} refreshKey="" disabled={false} onAsk={onAsk} />;
  const { rerender } = render(bar('p1'));
  fireEvent.click(await screen.findByRole('button', { name: label }));
  expect(onAsk).toHaveBeenCalledWith(expect.any(String), operation);
  expect(screen.getByText(/55% complete/)).toBeInTheDocument();
  rerender(bar('p2'));
  expect(screen.queryByText(/Test Street/)).toBeNull();
});

test('paused plans show status only', async () => {
  (api.getBuyerClosingHome as jest.Mock).mockResolvedValueOnce(response('CLOSING_PREP', 'PAUSED'));
  render(<BuyerPurchaseBar propertyId="p1" refreshKey="" disabled={false} onAsk={jest.fn()} />);
  await screen.findByRole('button', { name: 'Plan status' });
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

test('only the owner can start resuming a paused purchase', async () => {
  (api.getBuyerClosingHome as jest.Mock).mockResolvedValueOnce(response('CLOSING_PREP', 'PAUSED'));
  (api.getBuyerPlanOverview as jest.Mock).mockResolvedValueOnce({ success: true, data: {
    property: { id: 'p1' }, plan: { status: 'PAUSED' }, accessRole: 'OWNER',
  } });
  const onAsk = jest.fn();
  render(<BuyerPurchaseBar propertyId="p1" refreshKey="" disabled={false} onAsk={onAsk} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Resume purchase' }));
  expect(onAsk).toHaveBeenCalledWith('Resume my purchase', 'BUYER_LIFECYCLE_UPDATE');
});

test('recent owners get moving and cost shortcuts without pre-close actions', async () => {
  (api.getBuyerClosingHome as jest.Mock).mockResolvedValueOnce({ success: true, data: {
    presentationMode: 'RECENT_OWNER', overview: null, recentOwner: { property: { id: 'p1', address: 'Test Street' },
      journey: { stage: 'MOVE_IN', progress: { resolved: 2, total: 4, percent: 50 } } },
  } });
  const onAsk = jest.fn();
  render(<BuyerPurchaseBar propertyId="p1" refreshKey="" disabled={false} onAsk={onAsk} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Moving tasks' }));
  expect(onAsk).toHaveBeenCalledWith(expect.any(String), 'BUYER_MOVE_STATUS');
  expect(screen.queryByText('Contract dates')).toBeNull();
  expect(screen.getByText('Review handoff')).toBeInTheDocument();
});
