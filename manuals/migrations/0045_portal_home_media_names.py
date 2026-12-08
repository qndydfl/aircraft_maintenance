from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("manuals", "0044_portal_home_media")]

    operations = [
        migrations.AddField(
            model_name="portalhomesettings",
            name="media_image_name",
            field=models.CharField("대표 이미지 이름", max_length=120, blank=True),
        ),
        migrations.AddField(
            model_name="portalhomesettings",
            name="media_video_name",
            field=models.CharField("영상 이름", max_length=120, blank=True),
        ),
        migrations.RenameField("portalhomeslideimage", "alt_text", "name"),
        migrations.AlterField(
            model_name="portalhomeslideimage",
            name="name",
            field=models.CharField("이미지 이름", max_length=150, blank=True),
        ),
    ]
