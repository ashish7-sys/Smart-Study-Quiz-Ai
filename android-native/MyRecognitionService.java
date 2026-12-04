package com.studyquiz.ai;

import android.content.Intent;
import android.os.RemoteException;
import android.speech.RecognitionService;
import android.speech.SpeechRecognizer;

/**
 * Minimal stub RecognitionService required by Android / Samsung One UI's
 * VoiceInteractionServiceInfo & RoleManager validation.
 *
 * Without a valid exported RecognitionService referenced by
 * android:recognitionService in res/xml/assist_service.xml, Android and Samsung
 * One UI reject the VoiceInteractionService and revert the default Digital
 * Assistant back to "None".
 *
 * StudyQuiz AI handles live voice via its own Gemini Live pipeline, so this
 * service never touches the microphone or crashes if bound by the OS.
 */
public class MyRecognitionService extends RecognitionService {
    @Override
    protected void onStartListening(Intent recognizerIntent, Callback listener) {
        if (listener != null) {
            try {
                listener.error(SpeechRecognizer.ERROR_NO_MATCH);
            } catch (RemoteException ignored) {
                // Client disconnected
            }
        }
    }

    @Override
    protected void onCancel(Callback listener) {
        // No active local recognizer session to cancel
    }

    @Override
    protected void onStopListening(Callback listener) {
        if (listener != null) {
            try {
                listener.endOfSpeech();
            } catch (RemoteException ignored) {
                // Client disconnected
            }
        }
    }
}
