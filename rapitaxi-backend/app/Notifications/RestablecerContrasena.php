<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * El correo con el enlace para elegir una contraseña nueva.
 *
 * No se usa la notificacion que trae Laravel porque esa arma el enlace contra
 * una ruta web del backend, y aqui el backend es solo API: la pantalla donde el
 * usuario escribe la contraseña vive en el frontend, en otro dominio.
 */
class RestablecerContrasena extends Notification
{
    use Queueable;

    public function __construct(private string $token)
    {
    }

    /** @return array<int, string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        // El token viaja en la URL junto al correo: el broker de Laravel
        // necesita los dos para comprobar que el enlace es de esa persona.
        $enlace = sprintf(
            '%s?token=%s&email=%s',
            rtrim(config('app.frontend_reset_url'), '/'),
            $this->token,
            urlencode($notifiable->getEmailForPasswordReset())
        );

        $minutos = config('auth.passwords.users.expire', 60);

        return (new MailMessage)
            ->subject('Recuperar tu contraseña de RapiTaxi')
            ->greeting('Hola ' . ($notifiable->name ?: ''))
            ->line('Recibimos una solicitud para cambiar la contraseña de tu cuenta en el sistema de la Compañía de Taxis RapitaxisMontecristi S.A.')
            ->action('Elegir una contraseña nueva', $enlace)
            ->line("Este enlace caduca en {$minutos} minutos y solo se puede usar una vez.")
            ->line('Si no pediste este cambio, puedes ignorar este correo: tu contraseña seguirá siendo la misma.')
            ->salutation('Compañía de Taxis RapitaxisMontecristi S.A.');
    }
}
