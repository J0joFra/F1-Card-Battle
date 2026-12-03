package com.j0jofra.f1cardbattle;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/**
 * Voto e commento su Google Play senza uscire dal gioco (In-App Review di Google Play).
 * È Google a decidere se mostrare davvero la finestra (ha un suo limite di volte) e non dice se il giocatore
 * ha votato: il gioco sa solo che la richiesta è finita.
 */
@CapacitorPlugin(name = "PlayReview")
public class ReviewPlugin extends Plugin {

    @PluginMethod
    public void requestReview(PluginCall call) {
        ReviewManager manager = ReviewManagerFactory.create(getContext());
        manager.requestReviewFlow().addOnCompleteListener(request -> {
            if (!request.isSuccessful()) {
                Exception e = request.getException();
                call.reject("unavailable: " + (e != null ? e.getMessage() : "?"));
                return;
            }
            manager.launchReviewFlow(getActivity(), request.getResult()).addOnCompleteListener(flow -> call.resolve());
        });
    }
}
