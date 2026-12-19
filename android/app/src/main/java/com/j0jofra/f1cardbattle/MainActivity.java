package com.j0jofra.f1cardbattle;

import android.graphics.Color;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import com.google.android.gms.games.PlayGamesSdk;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    // spazio occupato da barra di stato, barra di navigazione e fotocamera (in px CSS), da passare al gioco
    private float insetTop, insetBottom;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PlayGamesPlugin.class);
        super.onCreate(savedInstanceState);
        // Schermo intero sotto le barre di sistema su tutte le versioni di Android (da Android 15 è obbligatorio):
        // barre trasparenti con icone chiare, perché il gioco ha lo sfondo scuro
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));
        handleInsets();
        // Play Games Services: all'avvio il giocatore entra in automatico con il suo account Play Giochi
        PlayGamesSdk.initialize(this);
    }

    /*
     * Il gioco disegna sotto le barre e lascia lo spazio giusto con le variabili CSS --safe-top e --safe-bottom:
     * qui si passano i valori veri, perché non tutte le WebView li danno con env(safe-area-inset-*).
     * Con la tastiera aperta la WebView si accorcia fino alla tastiera (con lo schermo intero Android non lo fa più da solo).
     */
    private void handleInsets() {
        WebView web = getBridge().getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(web, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            // barra di navigazione nascosta (per esempio da Game Booster di Samsung, che riconosce il gioco): può
            // riapparire sopra il gioco in qualsiasi momento, quindi il suo spazio si lascia libero lo stesso
            Insets nav = windowInsets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars());
            int bottom = Math.max(bars.bottom, nav.bottom);
            boolean keyboard = windowInsets.isVisible(WindowInsetsCompat.Type.ime()) && ime.bottom > bottom;
            ViewGroup.MarginLayoutParams mlp = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            // ai lati (telefono in orizzontale, fotocamera di lato) si lascia lo spazio con i margini
            mlp.leftMargin = bars.left;
            mlp.rightMargin = bars.right;
            mlp.bottomMargin = keyboard ? ime.bottom : 0;
            v.setLayoutParams(mlp);
            float density = getResources().getDisplayMetrics().density;
            insetTop = bars.top / density;
            insetBottom = keyboard ? 0 : bottom / density;
            pushInsets();
            return WindowInsetsCompat.CONSUMED;
        });
        // la pagina può caricarsi dopo che i valori sono arrivati: si ripassano a ogni caricamento
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                pushInsets();
            }
        });
        ViewCompat.requestApplyInsets(web);
    }

    private void pushInsets() {
        WebView web = getBridge().getWebView();
        String js = String.format(Locale.US,
            "(function(s){s.setProperty('--safe-top','%.1fpx');s.setProperty('--safe-bottom','%.1fpx');})(document.documentElement.style)",
            insetTop, insetBottom);
        web.post(() -> web.evaluateJavascript(js, null));
    }
}
