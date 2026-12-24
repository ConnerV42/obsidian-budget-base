// Made once and shared: a new formatter for every amount makes each redraw slower.
const createDollarFormat = (decimals: number) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: decimals,
  maximumFractionDigits: decimals
});

const wholeDollars = createDollarFormat(0);
const dollarsAndCents = createDollarFormat(2);

/** `$1,235` */
export const formatDollars = (amount: number): string => wholeDollars.format(amount);

/** `$1,234.50` */
export const formatDollarsAndCents = (amount: number): string => dollarsAndCents.format(amount);
