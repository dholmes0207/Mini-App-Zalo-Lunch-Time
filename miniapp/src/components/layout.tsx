import {
  AnimationRoutes,
  App,
  BottomNavigation,
  Icon,
  Route,
  SnackbarProvider,
  useLocation,
  useNavigate,
  ZMPRouter,
} from "zmp-ui";

import { ErrorBox, Loading } from "@/components/ui";
import { SessionProvider, useSession } from "@/lib/session";
import AdminHome from "@/pages/admin/index";
import RestaurantPage from "@/pages/admin/restaurant";
import MenuPhotoPage from "@/pages/admin/menu-photo";
import RestaurantsPage from "@/pages/admin/restaurants";
import RoundEditPage from "@/pages/admin/round";
import SummaryPage from "@/pages/admin/summary";
import UsersPage from "@/pages/admin/users";
import VouchersPage from "@/pages/admin/vouchers";
import PayPage, { PayOrderRedirect } from "@/pages/pay";
import PayHelpPage from "@/pages/pay-help";
import HomePage from "@/pages/index";
import JoinPage from "@/pages/join";
import { PrivacyPage, TermsPage } from "@/pages/legal";
import MePage from "@/pages/me";
import OrderPage from "@/pages/order";

const TABS = ["/", "/admin", "/me"];

function Tabs() {
  const { me } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  if (!TABS.includes(location.pathname)) return null;
  return (
    <BottomNavigation fixed activeKey={location.pathname} onChange={(key) => navigate(key, { animate: false })}>
      <BottomNavigation.Item key="/" label="Hôm nay" icon={<Icon icon="zi-home" />} activeIcon={<Icon icon="zi-home" />} />
      {me?.role === "admin" && (
        <BottomNavigation.Item key="/admin" label="Quản lý" icon={<Icon icon="zi-setting" />} activeIcon={<Icon icon="zi-setting" />} />
      )}
      <BottomNavigation.Item key="/me" label="Tôi" icon={<Icon icon="zi-user" />} activeIcon={<Icon icon="zi-user-solid" />} />
    </BottomNavigation>
  );
}

function Shell() {
  const { me, error, reload } = useSession();
  if (error && !me) {
    return (
      <div className="p-6 pt-24">
        <ErrorBox message={error} onRetry={reload} />
      </div>
    );
  }
  if (!me) return <Loading />;
  if (me.pending) {
    return (
      <AnimationRoutes>
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="*" element={<JoinPage />} />
      </AnimationRoutes>
    );
  }
  return (
    <>
      <AnimationRoutes>
        <Route path="/" element={<HomePage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/order/:restaurantId" element={<OrderPage />} />
        <Route path="/me" element={<MePage />} />
        <Route path="/admin" element={<AdminHome />} />
        <Route path="/admin/round/:date" element={<RoundEditPage />} />
        <Route path="/admin/summary/:roundId" element={<SummaryPage />} />
        <Route path="/admin/restaurants" element={<RestaurantsPage />} />
        <Route path="/admin/restaurants/:id" element={<RestaurantPage />} />
        <Route path="/admin/restaurants/:id/menu-photo" element={<MenuPhotoPage />} />
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="/admin/vouchers/:roundId" element={<VouchersPage />} />
        <Route path="/pay/:roundId/:restaurantId" element={<PayPage />} />
        <Route path="/pay/:orderId" element={<PayOrderRedirect />} />
        <Route path="/pay-help/:roundId" element={<PayHelpPage />} />
      </AnimationRoutes>
      <Tabs />
    </>
  );
}

const Layout = () => (
  <App theme="light">
    <SnackbarProvider>
      <SessionProvider>
        <ZMPRouter>
          <Shell />
        </ZMPRouter>
      </SessionProvider>
    </SnackbarProvider>
  </App>
);
export default Layout;
