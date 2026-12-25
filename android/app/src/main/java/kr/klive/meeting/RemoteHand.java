package kr.klive.meeting;

import org.json.JSONObject;

/** Executes accepted remote input. Only the control edition of the app contains an implementation. */
interface RemoteHand {
    /** Set by the implementation while the phone owner has it switched on. */
    final class Current {
        static RemoteHand hand;
        private Current() {}
    }

    boolean locked();
    void perform(JSONObject event);
    void showBadge(String name);
    void hideBadge();
}
