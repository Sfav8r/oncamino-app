package app.oncamino;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;

public class MainActivity extends BridgeActivity {

    // Stay22's "Let Me Allez" script turns taps into booking-site links. On the website that's
    // fine, but inside the app it once sent a tap on "Open the live Camino map" to Expedia.
    // The app skips that one script. Booking links people tap themselves, and the Stay22
    // beds map, are not touched.
    private static final String BLOCKED_SCRIPT_HOST = "lma.stay22.com";

    @Override
    protected void load() {
        super.load();
        bridge.setWebViewClient(
            new BridgeWebViewClient(bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    String host = request.getUrl().getHost();
                    if (!request.isForMainFrame() && BLOCKED_SCRIPT_HOST.equalsIgnoreCase(host)) {
                        return new WebResourceResponse("application/javascript", "utf-8", new ByteArrayInputStream(new byte[0]));
                    }
                    return super.shouldInterceptRequest(view, request);
                }
            }
        );
    }
}
