export type Role = "user" | "admin";

export type Me = {
  id: number;
  name: string;
  zaloName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  role: Role;
  status: "active" | "blocked";
  /** Signed in but not in the team yet (must enter the team code or be approved by an admin). */
  pending: boolean;
  createdAt: string;
  /** May use AI (OpenAI) image reading right now – admins, or members an admin allowed. */
  aiOcr: boolean;
  /** Allowed explicitly by an admin (Members toggle). */
  aiOcrGranted: boolean;
  /** The app owner: the only one who grants admin rights and picks their restaurants. */
  isOwner: boolean;
  /** Admin limited to these restaurants; [] = every restaurant. */
  adminRestaurantIds: number[];
};

export type MenuItem = {
  id: number;
  restaurantId: number;
  name: string;
  price: number;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
  /** Signed link to the dish photo (relative, use fileUrl()). */
  imageUrl: string | null;
};

export type Restaurant = {
  id: number;
  name: string;
  voucherName: string | null;
  contact: string | null;
  note: string | null;
  isActive: boolean;
  /** In the round that opens by itself every weekday. */
  autoInclude: boolean;
  /** QR to scan for applying a voucher at this restaurant / bank-transfer QR (relative links, use fileUrl()). */
  voucherQrUrl: string | null;
  payQrUrl: string | null;
  menu: MenuItem[];
};

export type RoundStatus = "scheduled" | "open" | "late" | "locked" | "finalized";

export type RoundTimes = {
  openTime: string;
  softCloseTime: string;
  hardCloseTime: string;
  remindFromTime: string;
  voucherDeadlineTime: string;
};

export type Round = {
  id: number;
  date: string;
  status: RoundStatus;
  openAt: string;
  softCloseAt: string;
  hardCloseAt: string;
  remindFromAt: string;
  voucherDeadlineAt: string;
  finalizedAt: string | null;
  times: RoundTimes;
  restaurantIds: number[];
  sentRestaurantIds: number[];
};

export type OrderItem = { id: number; menuItemId: number | null; name: string; price: number; quantity: number; note: string | null };

export type PaymentFlag = "restaurant_unverified" | "date_mismatch" | "date_unverified" | "code_reused" | "manual_edit";
export type PayStatus = "none" | "short" | "exact" | "over";

export type Payment = {
  id: number;
  orderId: number;
  submittedBy: number;
  submittedByName: string;
  type: "voucher" | "transfer";
  voucherCode: string | null;
  denomination: number | null;
  usesCount: number | null;
  amount: number;
  ocrRestaurantName: string | null;
  ocrUsedAt: string | null;
  flags: PaymentFlag[];
  isLate: boolean;
  hasImage: boolean;
  imageUrl: string | null;
  createdAt: string;
};

export type PaymentState = {
  total: number;
  paid: number;
  diff: number;
  status: PayStatus;
  flags: PaymentFlag[];
  payments: Payment[];
  /** Admin closed vouchers for this order's restaurant (no more sending / deleting). */
  closedAt: string | null;
  /** Vouchers are pooled per restaurant: everything sent for the restaurant vs. all its orders. */
  pool: PoolTotals;
};

export type PoolTotals = { total: number; paid: number; diff: number; status: PayStatus; orderCount: number };

/** Someone in a restaurant's pool: an orderer (orderId set) or a helper who only sent vouchers. */
export type PoolPerson = { userId: number; userName: string; orderId: number | null; orderTotal: number; sent: number };

export type RestaurantPool = PoolTotals & {
  roundId: number;
  restaurantId: number;
  restaurantName: string;
  closedAt: string | null;
  people: PoolPerson[];
  payments: Payment[];
};

export type RoundPool = PoolTotals & { restaurantId: number; restaurantName: string; closed: boolean };

export type RestaurantPayments = {
  round: Round;
  pool: RestaurantPool;
  myOrder: Order | null;
  restaurantQr: { voucherQrUrl: string | null; payQrUrl: string | null };
};

export type OrdererItem = { menuItemId: number | null; name: string; quantity: number };
export type Orderer = { userId: number; name: string; avatarUrl: string | null; items: OrdererItem[] };
export type Orderers = { peopleCount: number; restaurants: { restaurantId: number; people: Orderer[]; dishes: OrdererItem[] }[] };

export type Order = {
  id: number;
  roundId: number;
  userId: number;
  restaurantId: number;
  restaurantName: string;
  totalAmount: number;
  note: string | null;
  isLate: boolean;
  status: "active" | "cancelled";
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
  payment?: PaymentState;
};

export type Today = {
  date: string;
  serverTime: string;
  round: Round | null;
  restaurants: Restaurant[];
  myOrders: Order[];
  /** Who ordered where (names only), visible to everyone. */
  orderers: Orderers;
};

export type RestaurantSummary = {
  restaurantId: number;
  restaurantName: string;
  contact: string | null;
  sent: boolean;
  dishes: { name: string; quantity: number }[];
  totalPortions: number;
  totalAmount: number;
  orders: (Order & { userName: string })[];
  /** To share in the team group: with names. */
  text: string;
  /** To send to the restaurant: same dishes and notes, no names. */
  textForRestaurant: string;
};

export type Summary = {
  round: Round;
  restaurants: RestaurantSummary[];
  totalOrders: number;
  totalAmount: number;
};

export type PayableOrder = {
  orderId: number;
  userId: number;
  userName: string;
  restaurantId: number;
  restaurantName: string;
  total: number;
  paid: number;
  diff: number;
  status: PayStatus;
  closed: boolean;
};

export type OrderPayments = {
  round: Round;
  order: Order & { payment: PaymentState };
  ownerName: string;
  isMine: boolean;
  restaurantQr: { voucherQrUrl: string | null; payQrUrl: string | null };
};

/** Box in thousandths of the image width / height. */
export type PhotoBox = { x: number; y: number; w: number; h: number };
export type MenuDish = { name: string; price: number | null; description: string | null; photo: PhotoBox | null };

export type VoucherOverview = {
  roundId: number;
  date: string;
  status: RoundStatus;
  counts: { orders: number; none: number; short: number; done: number; flagged: number };
  remindText: string;
  restaurants: {
    restaurantId: number;
    restaurantName: string;
    closedAt: string | null;
    orderCount: number;
    orderTotal: number;
    paidTotal: number;
    diff: number;
    poolStatus: PayStatus;
    people: PoolPerson[];
    count50: number;
    count10: number;
    voucherTotal: number;
    transferTotal: number;
    imageCount: number;
    notDone: number;
    text: string;
    /** sent = what this person sent themselves for the restaurant (wherever it is stored). */
    orders: (PaymentState & { orderId: number; userId: number; userName: string; restaurantId: number; sent: number })[];
  }[];
};
