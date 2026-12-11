// Single source of truth for "what may this person do in Logistics", mirrored by
// resolveAccess on the server (which is the real gate — this only decides what to show).
//
//   manager  — admins, and users with is_logistics_manager. Everything.
//   receiver — users with is_logistics_receiver AND a home location. Their own site's
//              dispatches, confirming receipt there, and sending returns from it.

export const LOGISTICS_ENABLED = import.meta.env.VITE_ENABLE_LOGISTICS === 'true';

const rolesOf = (user) => new Set(String(user?.logistics_roles || '').split(',').map((r) => r.trim().toLowerCase()).filter(Boolean));

export const getLogisticsAccess = (user) => {
    const isManager = user?.role === 'admin' || Number(user?.is_logistics_manager) === 1;
    const isReceiver = !isManager && Number(user?.is_logistics_receiver) === 1;
    const roles = rolesOf(user);
    const isApprover = roles.has('approver');
    const isAuditor = roles.has('auditor');
    const isRequester = roles.has('requester');
    const hasLocation = !!user?.location_id;
    // Staff see everything; a site person sees their own location.
    const isStaff = isManager || isAuditor;
    return {
        isManager,
        isReceiver,
        isApprover,
        isAuditor,
        isRequester,
        isStaff,
        canApprove: isManager || isApprover,
        canRequest: isManager || isReceiver || (isRequester && hasLocation),
        hasAccess: LOGISTICS_ENABLED && (isManager || isReceiver || isApprover || isAuditor || (isRequester && hasLocation)),
        // Where each kind of person lands from the hub.
        home: isStaff ? '/logistics' : isApprover || isRequester ? '/logistics/requests' : '/logistics/dispatches',
        homeLocationId: user?.location_id ? String(user.location_id) : '',
    };
};
