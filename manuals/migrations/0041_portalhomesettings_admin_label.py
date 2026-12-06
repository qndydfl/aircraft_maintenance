from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("manuals", "0040_portalhomesettings_briefing_video_layout")]

    operations = [
        migrations.AlterModelOptions(
            name="portalhomesettings",
            options={
                "verbose_name": "Portal Home Settings Image",
                "verbose_name_plural": "Portal Home Settings Image",
            },
        ),
    ]
